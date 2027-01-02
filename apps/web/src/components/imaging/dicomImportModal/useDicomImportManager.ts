/**
 * useDicomImportManager.ts — Управление очередью демона и привязкой исследований (Мандат 8b <= 120 строк).
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { showToast } from "../../GlobalToast.js";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	bindDicomDaemonPatientApi,
	dismissDicomDaemonStudyApi,
	fetchDicomDaemonPendingApi,
	fetchDicomDaemonStatusApi,
	startDicomDaemonApi,
	stopDicomDaemonApi,
	triggerDicomDaemonScanNowApi,
	updateDicomDaemonConfigApi,
	type DicomDaemonConfigInput,
} from "../../../services/imagingApi";
import type { PendingStudyItem, DicomImportTabType, DicomDaemonStatus } from "./types";

function isAbortError(err: unknown): boolean {
	return (
		(err instanceof DOMException && err.name === "AbortError") ||
		(err instanceof Error && err.name === "AbortError")
	);
}

function formatDicomDaemonLoadError(err: unknown, fallback: string): string {
	if (err instanceof HttpResponseError && (err.status === 401 || err.status === 403)) {
		return "Недостаточно прав для просмотра очереди и настроек автопоиска КТ.";
	}
	return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

export function useDicomImportManager(isOpen: boolean, onStudyBound?: () => void) {
	const [activeTab, setActiveTab] = useState<DicomImportTabType>("pending");
	const [studies, setStudies] = useState<PendingStudyItem[]>([]);
	const [daemonStatus, setDaemonStatus] = useState<DicomDaemonStatus | null>(null);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isScanning, setIsScanning] = useState<boolean>(false);
	const [isTogglingDaemon, setIsTogglingDaemon] = useState<boolean>(false);
	const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
	const [actionPendingId, setActionPendingId] = useState<string | null>(null);
	const loadAbortRef = useRef<AbortController | null>(null);

	const loadData = useCallback(async () => {
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		try {
			setIsLoading(true);
			setLoadError(null);
			const [pendingRes, statusRes] = await Promise.allSettled([
				fetchDicomDaemonPendingApi({ signal: controller.signal }),
				fetchDicomDaemonStatusApi({ signal: controller.signal }),
			]);
			if (controller.signal.aborted) return;
			const errors: string[] = [];
			if (pendingRes.status === "fulfilled") {
				setStudies(pendingRes.value.pendingStudies);
			} else if (!isAbortError(pendingRes.reason)) {
				clientLogger.warn("[useDicomImportManager] Failed to load pending DICOM studies", pendingRes.reason);
				errors.push(
					formatDicomDaemonLoadError(
						pendingRes.reason,
						"Не удалось загрузить очередь снимков КТ.",
					),
				);
			}
			if (statusRes.status === "fulfilled" && statusRes.value) {
				setDaemonStatus(statusRes.value);
			} else if (statusRes.status === "rejected" && !isAbortError(statusRes.reason)) {
				clientLogger.warn("[useDicomImportManager] Failed to load DICOM daemon status", statusRes.reason);
				const statusErr = formatDicomDaemonLoadError(
					statusRes.reason,
					"Не удалось загрузить статус службы автопоиска КТ.",
				);
				if (!errors.includes(statusErr)) {
					errors.push(statusErr);
				}
			}
			if (errors.length > 0) {
				const combined = errors.join(" ");
				setLoadError(combined);
				showToast(combined, "error");
			}
		} catch (err: unknown) {
			if (isAbortError(err)) return;
			const msg = formatDicomDaemonLoadError(err, "Не удалось загрузить статус демона КТ");
			clientLogger.warn("[useDicomImportManager] Failed to load DICOM daemon queue", err);
			setLoadError(msg);
			showToast(msg, "error");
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
			} else {
				showToast(data.message || "Не удалось скрыть снимок из очереди", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Dismiss study failed", err);
			showToast(err instanceof Error ? err.message : "Не удалось скрыть снимок", "error");
		} finally {
			setActionPendingId(null);
		}
	};

	const handleToggleDaemon = async () => {
		const isRunning = Boolean(daemonStatus?.isRunning);
		try {
			setIsTogglingDaemon(true);
			const res = isRunning ? await stopDicomDaemonApi() : await startDicomDaemonApi();
			if (res.status) {
				setDaemonStatus(res.status);
			}
			showToast(
				res.message || (isRunning ? "Автопоиск снимков КТ остановлен" : "Автопоиск снимков КТ запущен"),
				"success",
			);
			await loadData();
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Toggle daemon failed", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось изменить состояние службы автопоиска КТ",
				"error",
			);
		} finally {
			setIsTogglingDaemon(false);
		}
	};

	const handleSaveDaemonConfig = async (config: DicomDaemonConfigInput) => {
		try {
			setIsSavingConfig(true);
			const res = await updateDicomDaemonConfigApi(config);
			if (res.status) {
				setDaemonStatus(res.status);
			}
			showToast(res.message || "Настройки автопоиска снимков КТ сохранены", "success");
			await loadData();
		} catch (err: unknown) {
			clientLogger.warn("[useDicomImportManager] Save daemon config failed", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить настройки автопоиска КТ",
				"error",
			);
		} finally {
			setIsSavingConfig(false);
		}
	};

	return {
		activeTab, setActiveTab, studies, daemonStatus, isLoading, loadError, isScanning,
		isTogglingDaemon, isSavingConfig, actionPendingId,
		loadData, handleScanNow, handleBindPatient, handleDismiss,
		handleToggleDaemon, handleSaveDaemonConfig,
	};
}
