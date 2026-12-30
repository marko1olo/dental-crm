import type {
	DatabaseSnapshot,
	DryRunRestoreResult,
	OfflineSyncQueueStatus,
} from "@dental/shared";
import {
	Activity,
	Clock,
	Database,
	HardDrive,
	RefreshCw,
	ShieldCheck,
	UploadCloud,
	Wifi,
	WifiOff,
	XCircle,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";
import { NetworkStatusIndicator } from "../sync/NetworkStatusIndicator";
import { OfflineSyncGuardModal } from "../sync/OfflineSyncGuardModal";
import {
	type ExportBackupResult,
	type LocalVaultSnapshotMeta,
	type RestoreBackupResult,
	createLocalDatabaseSnapshot,
	deleteLocalVaultSnapshot,
	exportOfflineClinicBackup,
	getAutoBackupScheduleStatus,
	getLocalVaultSnapshotContentAsync,
	importOfflineClinicBackup,
	inspectDenteBackup,
	listLocalVaultSnapshots,
	runDryRunRestoreVerification,
	startAutoBackupSchedule,
	stopAutoBackupSchedule,
} from "../../services/offline/offlineBackupService";
import {
	type OfflineCacheIntegrityReport,
	verifyLocalCacheIntegrity,
} from "../../services/offline/offlineIntegrityService";
import {
	type BackupArchiveItem,
	fetchBackupListApi,
	restoreClinicBackupApi,
} from "../../services/settingsApi";
import { OfflineBackupExportSection } from "./backup/OfflineBackupExportSection";
import { OfflineBackupIntegritySection } from "./backup/OfflineBackupIntegritySection";
import { OfflineBackupRestoreSection } from "./backup/OfflineBackupRestoreSection";
import {
	BackupScheduleConfig,
	BackupSnapshotList,
	EmergencyRestoreWizard,
	LocalVaultStorageIndicator,
} from "./backupVaultModules";

type VaultSection = "export" | "restore" | "snapshots" | "scheduler" | "wizard" | "integrity";

interface OfflineBackupVaultPanelProps {
	organizationId?: string | undefined;
	clinicName?: string | undefined;
	initialSyncQueueStatus?: Partial<OfflineSyncQueueStatus> | undefined;
}

export function formatOfflineVaultHeadline(status: {
	readonly isOnline: boolean;
	readonly totalPending: number;
	readonly failedCount: number;
}): string {
	if (!status.isOnline) {
		return "Автономный режим: изменения копятся локально";
	}
	if (status.failedCount > 0 || status.totalPending > 0) {
		return "Режим синхронизации: есть неотправленные изменения";
	}
	return "Режим синхронизации: все данные отправлены";
}

export function formatOfflineVaultStatusText(status: {
	readonly isOnline: boolean;
	readonly totalPending: number;
	readonly failedCount: number;
}): string {
	const pending = Math.max(0, Math.trunc(status.totalPending));
	const failed = Math.max(0, Math.trunc(status.failedCount));
	if (status.isOnline) {
		if (failed > 0) {
			return `Локальные данные сохранены. Неотправленных изменений: ${pending}, с ошибками: ${failed}. Проверьте очередь синхронизации.`;
		}
		return `Локальные данные сохранены. Неотправленных изменений: ${pending}.`;
	}
	if (failed > 0) {
		return `Нет связи с сервером. В очереди на отправку: ${pending}, с ошибками: ${failed}.`;
	}
	return `Нет связи с сервером. В очереди на отправку: ${pending}.`;
}

export const OfflineBackupVaultPanel: React.FC<OfflineBackupVaultPanelProps> = ({
	organizationId,
	clinicName,
	initialSyncQueueStatus,
}) => {
	const [activeSection, setActiveSection] = useState<VaultSection>("export");
	const [isSyncGuardOpen, setIsSyncGuardOpen] = useState(false);

	// Export state
	const [exportPassphrase, setExportPassphrase] = useState("");
	const [showExportPassphrase, setShowExportPassphrase] = useState(false);
	const [exportNotes, setExportNotes] = useState("");
	const [isExporting, setIsExporting] = useState(false);
	const [lastExportResult, setLastExportResult] = useState<ExportBackupResult | null>(null);
	const [exportError, setExportError] = useState<string | null>(null);

	// Import & Restore state
	const [importPassphrase, setImportPassphrase] = useState("");
	const [showImportPassphrase, setShowImportPassphrase] = useState(false);
	const [importRawText, setImportRawText] = useState<string | null>(null);
	const [importFileName, setImportFileName] = useState<string | null>(null);
	const [dryRunResult, setDryRunResult] = useState<DryRunRestoreResult | null>(null);
	const [inspectError, setInspectError] = useState<string | null>(null);
	const [isImporting, setIsImporting] = useState(false);
	const [isExecutingDryRun, setIsExecutingDryRun] = useState(false);
	const [lastRestoreResult, setLastRestoreResult] = useState<RestoreBackupResult | null>(null);
	const [restoreError, setRestoreError] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	// Snapshot state
	const [vaultSnapshots, setVaultSnapshots] = useState<LocalVaultSnapshotMeta[]>([]);
	const [serverBackups, setServerBackups] = useState<BackupArchiveItem[]>([]);
	const [isLoadingServerBackups, setIsLoadingServerBackups] = useState(false);
	const [serverBackupsError, setServerBackupsError] = useState<string | null>(null);
	const [restoringServerFilename, setRestoringServerFilename] = useState<string | null>(null);
	const [schedulerStatus, setSchedulerStatus] = useState(getAutoBackupScheduleStatus());
	const [schedulerIntervalMin, setSchedulerIntervalMin] = useState<number>(60);

	// Integrity report
	const [integrityReport, setIntegrityReport] = useState<OfflineCacheIntegrityReport | null>(null);
	const [isCheckingIntegrity, setIsCheckingIntegrity] = useState(false);

	// Online status
	const [isOnline, setIsOnline] = useState<boolean>(
		typeof navigator !== "undefined" ? navigator.onLine : true,
	);
	const [syncQueueStatus, setSyncQueueStatus] = useState<OfflineSyncQueueStatus>(() => ({
		mode: isOnline ? "ONLINE_SYNCED" : "OFFLINE_BUFFERING",
		totalPending: 0,
		inFlightCount: 0,
		failedCount: 0,
		committedCount: 0,
		oldestPendingTimestampMs: null,
		lastReplicatedTimestampMs: Date.now(),
		isOnline,
		storageDriver: "indexeddb",
		survivabilityGrade: "HEALTHY",
		unflushedMemoryBytes: 0,
		...initialSyncQueueStatus,
	}));

	useEffect(() => {
		setVaultSnapshots(listLocalVaultSnapshots());
		setSchedulerStatus(getAutoBackupScheduleStatus());
		runIntegrityCheck(false);

		const handleOnline = () => {
			setIsOnline(true);
			setSyncQueueStatus((prev) => ({ ...prev, isOnline: true, mode: "ONLINE_SYNCED" }));
		};
		const handleOffline = () => {
			setIsOnline(false);
			setSyncQueueStatus((prev) => ({ ...prev, isOnline: false, mode: "OFFLINE_BUFFERING", survivabilityGrade: "DEGRADED" }));
		};

		window.addEventListener("online", handleOnline);
		window.addEventListener("offline", handleOffline);
		return () => {
			window.removeEventListener("online", handleOnline);
			window.removeEventListener("offline", handleOffline);
		};
	}, []);

	const refreshVaultSnapshots = () => setVaultSnapshots(listLocalVaultSnapshots());

	const loadServerBackups = React.useCallback(async (signal?: AbortSignal) => {
		setIsLoadingServerBackups(true);
		setServerBackupsError(null);
		try {
			const list = await fetchBackupListApi(signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setServerBackups(list);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[OfflineBackupVaultPanel] Failed to fetch server backups", err, {
				module: "OfflineBackupVaultPanel",
			});
			setServerBackupsError(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить список серверных резервных копий. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoadingServerBackups(false);
			}
		}
	}, []);

	useEffect(() => {
		if (!isOnline) return;
		const controller = new AbortController();
		void loadServerBackups(controller.signal);
		return () => controller.abort();
	}, [isOnline, loadServerBackups]);

	const handleRestoreServerBackup = async (filename: string, includeMedia: boolean) => {
		setRestoringServerFilename(filename);
		try {
			const result = await restoreClinicBackupApi({ filename, includeMedia });
			showToast(
				`Данные клиники восстановлены из «${result.filename}» (таблиц: ${result.restoredTables}, записей: ${result.restoredRows})`,
				"success",
			);
			await loadServerBackups();
		} catch (err: unknown) {
			clientLogger.warn("[OfflineBackupVaultPanel] Failed to restore server backup", err, {
				module: "OfflineBackupVaultPanel",
				filename,
			});
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось восстановить резервную копию. Текущие данные не изменены.",
				"error",
			);
		} finally {
			setRestoringServerFilename(null);
		}
	};

	const runIntegrityCheck = async (autoRepair = false) => {
		setIsCheckingIntegrity(true);
		try {
			const report = await verifyLocalCacheIntegrity({ autoRepair, organizationId });
			setIntegrityReport(report);
			if (report) {
				setSyncQueueStatus((prev) => ({
					...prev,
					totalPending: report.storesStats.mutationsCount,
					unflushedMemoryBytes: report.storageEstimate.usageBytes,
				}));
			}
		} catch (err) {
			clientLogger.error("Integrity check failed:", err);
			showToast(
				err instanceof Error ? err.message : "Не удалось проверить целостность локального буфера",
				"error",
			);
		} finally {
			setIsCheckingIntegrity(false);
		}
	};

	const handleExport = async (preferPicker = false) => {
		setIsExporting(true);
		setExportError(null);
		try {
			const result = await exportOfflineClinicBackup({
				organizationId,
				passphrase: exportPassphrase || undefined,
				preferFileSystemPicker: preferPicker,
				meta: { clinicName: clinicName || "DENTE Клиника", notes: exportNotes || "Автономная резервная копия Vault" },
			});
			setLastExportResult(result);
			refreshVaultSnapshots();
		} catch (err: unknown) {
			setExportError(err instanceof Error ? err.message : "Ошибка создания резервной копии");
		} finally {
			setIsExporting(false);
		}
	};

	const processBackupFile = (file: File) => {
		setImportFileName(file.name);
		setInspectError(null);
		setDryRunResult(null);
		const reader = new FileReader();
		reader.onload = (event) => {
			const text = typeof event.target?.result === "string" ? event.target.result : "";
			setImportRawText(text);
			const validation = inspectDenteBackup(text);
			if (validation.valid && validation.header) {
				executeDryRun(text, importPassphrase);
			} else {
				setInspectError(validation.error || "Некорректный файл архива DENTE");
			}
		};
		reader.readAsText(file, "UTF-8");
	};

	const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		processBackupFile(file);
	};

	const executeDryRun = (rawText: string, pass?: string) => {
		setIsExecutingDryRun(true);
		try {
			const dryRun = runDryRunRestoreVerification(rawText, { passphrase: pass || undefined, targetOrganizationId: organizationId });
			setDryRunResult(dryRun);
		} catch (err: unknown) {
			setInspectError(err instanceof Error ? err.message : "Ошибка проверки архива");
		} finally {
			setIsExecutingDryRun(false);
		}
	};

	const handleRestore = async () => {
		if (!importRawText) return;
		setIsImporting(true);
		setRestoreError(null);
		try {
			const result = await importOfflineClinicBackup(importRawText, { passphrase: importPassphrase || undefined });
			setLastRestoreResult(result);
			runIntegrityCheck(false);
			refreshVaultSnapshots();
		} catch (err: unknown) {
			setRestoreError(err instanceof Error ? err.message : "Ошибка восстановления из резервной копии");
		} finally {
			setIsImporting(false);
		}
	};

	const handleToggleScheduler = () => {
		if (schedulerStatus.isRunning) {
			stopAutoBackupSchedule();
			setSchedulerStatus(getAutoBackupScheduleStatus());
		} else {
			const status = startAutoBackupSchedule({
				intervalMinutes: schedulerIntervalMin,
				organizationId,
				passphrase: exportPassphrase || undefined,
				onBackupComplete: () => {
					refreshVaultSnapshots();
					setSchedulerStatus(getAutoBackupScheduleStatus());
				},
			});
			setSchedulerStatus(status);
		}
	};

	const handleRestoreSnapshot = async (snapshotId: string) => {
		const content = await getLocalVaultSnapshotContentAsync(snapshotId);
		if (!content) return;
		setImportRawText(content);
		setImportFileName(`Снимок Vault (${snapshotId})`);
		executeDryRun(content, importPassphrase);
		setActiveSection("restore");
	};

	const handleDeleteSnapshot = (snapshotId: string) => {
		deleteLocalVaultSnapshot(snapshotId);
		refreshVaultSnapshots();
	};

	const SECTIONS: Array<{ id: VaultSection; label: string; icon: React.ReactNode }> = [
		{ id: "export", label: "Экспорт", icon: <HardDrive size={15} /> },
		{ id: "restore", label: "Восстановление", icon: <UploadCloud size={15} /> },
		{ id: "snapshots", label: "Журнал копий", icon: <Database size={15} /> },
		{ id: "scheduler", label: "Автобэкап", icon: <Clock size={15} /> },
		{ id: "wizard", label: "Аварийный выход", icon: <ShieldCheck size={15} /> },
		{ id: "integrity", label: "Целостность", icon: <ShieldCheck size={15} /> },
	];

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "4px 0 12px 0", boxSizing: "border-box" }} data-testid="offline-vault-modal">
			{/* SURVIVABILITY STATUS BANNER */}
			<div
				style={{
					background: isOnline ? "var(--paper-strong, #ffffff)" : "rgba(245, 158, 11, 0.08)",
					border: isOnline ? "1px solid var(--line, rgba(0,0,0,0.08))" : "1px solid rgba(245, 158, 11, 0.3)",
					borderRadius: "10px",
					padding: "10px 14px",
					display: "flex",
					flexWrap: "wrap",
					alignItems: "center",
					justifyContent: "space-between",
					gap: "12px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
					<div
						style={{
							width: "36px",
							height: "36px",
							borderRadius: "8px",
							background: isOnline ? "rgba(16, 185, 129, 0.12)" : "rgba(245, 158, 11, 0.16)",
							color: isOnline ? "var(--ok-fg)" : "var(--warn-fg)",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
						}}
					>
						{isOnline ? <Wifi size={18} /> : <WifiOff size={18} />}
					</div>
					<div>
						<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
							<h3 style={{ margin: 0, fontSize: "14.5px", fontWeight: "600", color: "var(--ink)" }}>
								{formatOfflineVaultHeadline(syncQueueStatus)}
							</h3>
							<NetworkStatusIndicator onOpenModal={() => setIsSyncGuardOpen(true)} />
							{syncQueueStatus.failedCount > 0 && (
								<span style={{ fontSize: "11px", fontWeight: "700", padding: "2px 8px", borderRadius: "12px", background: "rgba(239, 68, 68, 0.15)", color: "var(--bad-fg)", display: "inline-flex", alignItems: "center", gap: "4px" }}>
									<XCircle size={12} /> Ошибок: {syncQueueStatus.failedCount}
								</span>
							)}
						</div>
						<p style={{ margin: "4px 0 0", fontSize: "13px", color: "var(--muted, #64748b)" }}>
							{formatOfflineVaultStatusText(syncQueueStatus)}
						</p>
					</div>
				</div>

				<div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => runIntegrityCheck(false)} disabled={isCheckingIntegrity} leftIcon={<RefreshCw size={14} className={isCheckingIntegrity ? "spin-animation" : ""} />}>
						<span>{isCheckingIntegrity ? "Проверяем" : "Проверить сохранность"}</span>
					</DenteButton>
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => setIsSyncGuardOpen(true)} data-testid="open-sync-guard-modal-btn" leftIcon={<Activity size={14} />}>
						<span>Очередь синхронизации</span>
					</DenteButton>
				</div>
			</div>

			{/* STORAGE & CRYPTO INDICATOR */}
			<LocalVaultStorageIndicator integrityReport={integrityReport} isCheckingIntegrity={isCheckingIntegrity} onRefreshIntegrity={() => runIntegrityCheck(false)} organizationId={organizationId} />

			{/* SECTION TABS */}
			<div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", padding: "4px", borderRadius: "10px", background: "var(--paper-soft)", border: "1px solid var(--line)", width: "100%", boxSizing: "border-box" }} role="tablist">
				{SECTIONS.map((tab) => {
					const isActive = activeSection === tab.id;
					return (
						<DenteButton
							key={tab.id}
							type="button"
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							role="tab"
							aria-selected={isActive}
							onClick={() => setActiveSection(tab.id)}
							leftIcon={<span className="inline-flex shrink-0" style={{ color: isActive ? "var(--teal-text)" : "var(--muted)" }}>{tab.icon}</span>}
							className={`whitespace-nowrap shrink-0 gap-1.5 ${isActive ? "border-[var(--teal)] bg-[var(--teal-surface,rgba(13,148,136,0.14))] text-[var(--ink)] font-semibold" : "border border-[var(--line)] bg-[var(--paper)] text-[var(--muted)]"}`}
						>
							<span>{tab.label}</span>
						</DenteButton>
					);
				})}
			</div>

			{/* TAB CONTENTS */}
			{activeSection === "export" && (
				<OfflineBackupExportSection exportPassphrase={exportPassphrase} setExportPassphrase={setExportPassphrase} showExportPassphrase={showExportPassphrase} setShowExportPassphrase={setShowExportPassphrase} exportNotes={exportNotes} setExportNotes={setExportNotes} isExporting={isExporting} handleExport={handleExport} exportError={exportError} lastExportResult={lastExportResult} />
			)}

			{activeSection === "restore" && (
				<OfflineBackupRestoreSection fileInputRef={fileInputRef} handleFileSelect={handleFileSelect} onFileSelected={processBackupFile} importFileName={importFileName} inspectError={inspectError} dryRunResult={dryRunResult} importRawText={importRawText} importPassphrase={importPassphrase} showImportPassphrase={showImportPassphrase} setShowImportPassphrase={setShowImportPassphrase} handlePassphraseChangeForDryRun={(p) => { setImportPassphrase(p); if (importRawText) executeDryRun(importRawText, p); }} executeDryRun={executeDryRun} isExecutingDryRun={isExecutingDryRun} handleRestore={handleRestore} isImporting={isImporting} restoreError={restoreError} lastRestoreResult={lastRestoreResult} />
			)}

			{activeSection === "snapshots" && (
				<BackupSnapshotList
					vaultSnapshots={vaultSnapshots}
					handleRestoreSnapshot={handleRestoreSnapshot}
					handleDeleteSnapshot={handleDeleteSnapshot}
					handleCreateSnapshot={() => void handleExport(false)}
					isCreatingSnapshot={isExporting}
					serverBackups={serverBackups}
					isLoadingServerBackups={isLoadingServerBackups}
					serverBackupsError={serverBackupsError}
					restoringServerFilename={restoringServerFilename}
					onRefreshServerBackups={() => {
						void loadServerBackups();
					}}
					onRestoreServerBackup={handleRestoreServerBackup}
				/>
			)}

			{activeSection === "scheduler" && (
				<BackupScheduleConfig schedulerStatus={schedulerStatus} schedulerIntervalMin={schedulerIntervalMin} setSchedulerIntervalMin={setSchedulerIntervalMin} handleToggleScheduler={handleToggleScheduler} />
			)}

			{activeSection === "wizard" && (
				<EmergencyRestoreWizard vaultSnapshots={vaultSnapshots} onExecuteRestore={async (raw, pass) => importOfflineClinicBackup(raw, { passphrase: pass })} onDryRunVerify={(raw, pass) => runDryRunRestoreVerification(raw, { passphrase: pass, targetOrganizationId: organizationId })} pendingMutationsCount={syncQueueStatus.totalPending} onComplete={() => { refreshVaultSnapshots(); setActiveSection("snapshots"); }} />
			)}

			{activeSection === "integrity" && (
				<OfflineBackupIntegritySection runIntegrityCheck={(att) => { void runIntegrityCheck(att ?? false); }} isCheckingIntegrity={isCheckingIntegrity} integrityReport={integrityReport} />
			)}

			<OfflineSyncGuardModal isOpen={isSyncGuardOpen} onClose={() => setIsSyncGuardOpen(false)} />
		</div>
	);
};
