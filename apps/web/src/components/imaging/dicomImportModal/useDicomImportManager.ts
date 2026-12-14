/**
 * useDicomImportManager.ts — Управление очередью демона и привязкой исследований (Мандат 8b <= 120 строк).
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { showToast } from "../../GlobalToast.js";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	bindDicomDaemonPatientApi,
	dismissDicomDaemonStudyApi,
	fetchDicomDaemonPendingApi,
	fetchDicomDaemonStatusApi,
	triggerDicomDaemonScanNowApi,
} from "../../../services/imagingApi";
import type { PendingStudyItem, DicomImportTabType, DicomDaemonStatus } from "./types";

export function useDicomImportManager(isOpen: boolean, onStudyBound?: () => void) {
	const [activeTab, setActiveTab] = useState<DicomImportTabType>("pending");
	const [studies, setStudies] = useState<PendingStudyItem[]>([]);
	const [daemonStatus, setDaemonStatus] = useState<DicomDaemonStatus | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [isScanning, setIsScanning] = useState<boolean>(false);
	const [actionPendingId, setActionPendingId] = useState<string | null>(null);
	const loadAbortRef = useRef<AbortController | null>(null);

	const loadData = useCallback(async () => {
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		try {
			setIsLoading(true);
			const [pendingRes, statusRes] = await Promise.allSettled([
				fetchDicomDaemonPendingApi({ signal: controller.signal }),
				fetchDicomDaemonStatusApi({ signal: controller.signal }),
			]);
			if (controller.signal.aborted) return;
			if (pendingRes.status === "fulfilled") {
				setStudies(pendingRes.value.pendingStudies);
			}
			if (statusRes.status === "fulfilled" && statusRes.value) {
				setDaemonStatus(statusRes.value);
			}
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[useDicomImportManager] Failed to load DICOM daemon queue", err);
			showToast("Не удалось загрузить статус демона КТ", "error");
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		if (isOpen) {
			void loadData();
		} else {
			loadAbortRef.current?.abort();
		}
		return () => {
			loadAbortRef.current?.abort();
		};
	}, [isOpen, loadData]);

	const handleScanNow = async () => {
		try {
			setIsScanning(true);
			const data = await triggerDicomDaemonScanNowApi();
			if (data.success) {
				showToast(data.message || "Сканирование завершено", "success");
				await loadData();
			} else {
				showToast(data.message || "Ошибка сканирования", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Scan now failed", err);
			showToast(err instanceof Error ? err.message : "Сетевой сбой при запуске сканирования", "error");
		} finally {
			setIsScanning(false);
		}
	};

	const handleBindPatient = async (studyId: string, patientId: string) => {
		try {
			setActionPendingId(studyId);
			const data = await bindDicomDaemonPatientApi(studyId, patientId);
			if (data.success) {
				showToast(data.message || "Исследование КТ привязано к пациенту", "success");
				setStudies((prev) => prev.filter((s) => s.id !== studyId));
				onStudyBound?.();
			} else {
				showToast(data.message || "Не удалось привязать КТ", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Bind patient failed", err);
			showToast(err instanceof Error ? err.message : "Сбой запроса привязки", "error");
		} finally {
			setActionPendingId(null);
		}
	};

	const handleDismiss = async (studyId: string) => {
		try {
			setActionPendingId(studyId);
			const data = await dismissDicomDaemonStudyApi(studyId);
			if (data.success) {
				showToast("Снимок скрыт из очереди", "info");
				setStudies((prev) => prev.filter((s) => s.id !== studyId));
			}
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Dismiss study failed", err);
			showToast(err instanceof Error ? err.message : "Не удалось скрыть снимок", "error");
		} finally {
			setActionPendingId(null);
		}
	};

	return {
		activeTab, setActiveTab, studies, daemonStatus, isLoading, isScanning,
		actionPendingId, handleScanNow, handleBindPatient, handleDismiss,
	};
}
