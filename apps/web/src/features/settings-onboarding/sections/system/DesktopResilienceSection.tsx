import React, { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Download, History, RefreshCw } from "lucide-react";
import { showToast } from "../../../../components/GlobalToast";
import { GraphicsDiagnosticsBanner } from "../../../../components/diagnostics/GraphicsDiagnosticsBanner";
import { CbctProblemReportModal } from "../../../../components/diagnostics/CbctProblemReportModal";
import {
	DenteBadge,
	DenteButton,
	DenteInlineConfirm,
	DenteStatusBanner,
	DenteSwitch,
} from "../../../../components/ui";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue.js";
import { getDesktopNativeApi } from "../../../../native/desktop/platformDetection";
import {
	checkDesktopUpdates,
	getDesktopUpdatePrefs,
	setDesktopInstallOnQuit,
	setDesktopSkipVersion,
} from "../../../../native/desktop/updatesBridge";
import type {
	DesktopGraphicsDiagnostics,
	DesktopNativeApi,
	DesktopRollbackStatus,
	DesktopUpdateInfo,
	DesktopUpdatePrefs,
} from "../../../../native/desktop/types";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { triggerBrowserBlobDownload } from "../../../../services/settingsApi";

export interface DesktopResilienceSectionProps {
	readonly desktopApiOverride?: DesktopNativeApi | null | undefined;
	readonly initialGraphicsDiagnostics?: DesktopGraphicsDiagnostics | null | undefined;
	readonly initialRollbackStatus?: DesktopRollbackStatus | null | undefined;
	readonly initialUpdatePrefs?: DesktopUpdatePrefs | null | undefined;
	readonly initialUpdateCheckInfo?: DesktopUpdateInfo | null | undefined;
}

export interface DesktopUpdateCapabilities {
	readonly canToggleInstallOnQuit: boolean;
	readonly canResetSkipVersion: boolean;
	readonly canCheckUpdates: boolean;
	readonly hasUpdatesSection: boolean;
}

export interface DesktopUpdateStatusView {
	readonly tone: "info" | "neutral";
	readonly label: string;
}

type FailedUpdateAction = "prefs_load" | "install_on_quit" | "reset_skip" | "check_updates";

/**
 * Pure helper: decides which updater controls the current desktop bridge actually supports.
 * Fails closed on partial mocks so dead buttons or toggles are never rendered.
 */
export function resolveDesktopUpdateCapabilities(
	nativeApi: DesktopNativeApi | null | undefined,
): DesktopUpdateCapabilities {
	const canToggleInstallOnQuit = Boolean(
		nativeApi &&
			typeof nativeApi.getUpdatePrefs === "function" &&
			typeof nativeApi.setInstallOnQuit === "function",
	);
	const canResetSkipVersion = Boolean(
		nativeApi && typeof nativeApi.setSkipVersion === "function",
	);
	const canCheckUpdates = Boolean(
		nativeApi && typeof nativeApi.checkForUpdates === "function",
	);
	return {
		canToggleInstallOnQuit,
		canResetSkipVersion,
		canCheckUpdates,
		hasUpdatesSection: canToggleInstallOnQuit || canCheckUpdates,
	};
}

/**
 * Pure helper: formats update check result into calm clinical Russian status text.
 */
export function resolveDesktopUpdateStatusView(
	updateInfo: DesktopUpdateInfo | null | undefined,
	displayedSkipVersion?: string | null | undefined,
): DesktopUpdateStatusView | null {
	if (!updateInfo || updateInfo.error) {
		return null;
	}
	if (updateInfo.updateAvailable) {
		const nextVersion =
			(typeof updateInfo.latestVersion === "string" && updateInfo.latestVersion.trim()) ||
			updateInfo.currentVersion;
		return {
			tone: "info",
			label: `Доступна версия ${nextVersion}`,
		};
	}
	const skipped =
		typeof updateInfo.skippedVersion === "string" ? updateInfo.skippedVersion.trim() : "";
	if (skipped) {
		if (displayedSkipVersion && displayedSkipVersion.trim() === skipped) {
			return null;
		}
		return {
			tone: "neutral",
			label: `Версия ${skipped} пропущена`,
		};
	}
	return {
		tone: "neutral",
		label: "У вас актуальная версия",
	};
}

/**
 * Pure helper: decides whether rollback button should be rendered.
 * Fail-closed: only true inside desktop bridge with a populated backup slot.
 */
export function canShowDesktopRollbackControl(
	nativeApi: DesktopNativeApi | null | undefined,
	rollbackStatus: DesktopRollbackStatus | null | undefined,
): boolean {
	if (!nativeApi || typeof nativeApi.rollbackToPreviousVersion !== "function") {
		return false;
	}
	return Boolean(rollbackStatus && rollbackStatus.available === true);
}

/**
 * Desktop-only diagnostics, updates & recovery section inside ClinicDiagnosticsPanel.
 * Renders null (0px) in web browsers when `window.denteDesktopNative` is absent.
 * Uses only Secondary / Ghost / Destructive-Ghost buttons to keep 1 Primary CTA on the panel.
 */
export const DesktopResilienceSection: React.FC<DesktopResilienceSectionProps> = ({
	desktopApiOverride,
	initialGraphicsDiagnostics = null,
	initialRollbackStatus = null,
	initialUpdatePrefs = null,
	initialUpdateCheckInfo = null,
}) => {
	const nativeApi = desktopApiOverride !== undefined ? desktopApiOverride : getDesktopNativeApi();
	const updateCaps = resolveDesktopUpdateCapabilities(nativeApi);

	const [rollbackStatus, setRollbackStatus] = useState<DesktopRollbackStatus | null>(
		initialRollbackStatus,
	);
	const [isExportingJournal, setIsExportingJournal] = useState(false);
	const [isRollingBack, setIsRollingBack] = useState(false);
	const [isProblemReportOpen, setIsProblemReportOpen] = useState(false);
	const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
	const [desktopError, setDesktopError] = useState<string | null>(null);
	const [lastFailedAction, setLastFailedAction] = useState<"journal_copy" | "journal_download" | "rollback" | null>(
		null,
	);

	const [updatePrefs, setUpdatePrefs] = useState<DesktopUpdatePrefs | null>(initialUpdatePrefs);
	const [prefsLoaded, setPrefsLoaded] = useState<boolean>(initialUpdatePrefs !== null);
	const [isSavingPrefs, setIsSavingPrefs] = useState(false);
	const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
	const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(
		initialUpdateCheckInfo?.error ? null : initialUpdateCheckInfo,
	);
	const [updatesError, setUpdatesError] = useState<string | null>(
		initialUpdateCheckInfo?.error ?? null,
	);
	const [lastFailedUpdateAction, setLastFailedUpdateAction] = useState<FailedUpdateAction | null>(
		initialUpdateCheckInfo?.error ? "check_updates" : null,
	);
	const [pendingInstallOnQuit, setPendingInstallOnQuit] = useState<boolean | null>(null);

	const mountedRef = useRef(true);
	const savingPrefsRef = useRef(false);
	const checkingUpdatesRef = useRef(false);
	const lastFailedUpdateActionRef = useRef<FailedUpdateAction | null>(
		initialUpdateCheckInfo?.error ? "check_updates" : null,
	);

	const setUpdateFailure = useCallback((action: FailedUpdateAction | null, message: string | null) => {
		lastFailedUpdateActionRef.current = action;
		setLastFailedUpdateAction(action);
		setUpdatesError(message);
	}, []);

	const clearUpdateFailureIfMatches = useCallback((...actions: FailedUpdateAction[]) => {
		if (lastFailedUpdateActionRef.current && actions.includes(lastFailedUpdateActionRef.current)) {
			lastFailedUpdateActionRef.current = null;
			setLastFailedUpdateAction(null);
			setUpdatesError(null);
		}
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const hasJournalBridge = Boolean(nativeApi && typeof nativeApi.getDiagnosticJournal === "function");
	const showRollbackControl = canShowDesktopRollbackControl(nativeApi, rollbackStatus);

	useEffect(() => {
		if (!nativeApi || initialRollbackStatus !== null) return;
		if (typeof nativeApi.getRollbackStatus !== "function") return;
		let cancelled = false;
		void nativeApi
			.getRollbackStatus()
			.then((status) => {
				if (!cancelled && status) {
					setRollbackStatus(status);
				}
			})
			.catch((err: unknown) => {
				clientLogger.warn("[DesktopResilienceSection] Failed to check rollback slot status", err, {
					module: "DesktopResilienceSection",
				});
			});
		return () => {
			cancelled = true;
		};
	}, [nativeApi, initialRollbackStatus]);

	const loadUpdatePrefs = useCallback(
		async (shouldApply?: () => boolean) => {
			if (!updateCaps.canToggleInstallOnQuit || !nativeApi) return;
			try {
				const loaded = await getDesktopUpdatePrefs(nativeApi);
				if (shouldApply && !shouldApply()) return;
				if (!mountedRef.current) return;
				if (loaded) {
					setUpdatePrefs(loaded);
					setPrefsLoaded(true);
					clearUpdateFailureIfMatches("prefs_load");
				}
			} catch (err: unknown) {
				if (shouldApply && !shouldApply()) return;
				if (!mountedRef.current) return;
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось загрузить настройки обновлений — данные клиники не затронуты. Нажмите «Повторить».";
				clientLogger.warn("[DesktopResilienceSection] Failed to load update prefs", err, {
					module: "DesktopResilienceSection",
				});
				setPrefsLoaded(false);
				setUpdateFailure("prefs_load", msg);
			}
		},
		[clearUpdateFailureIfMatches, nativeApi, setUpdateFailure, updateCaps.canToggleInstallOnQuit],
	);

	useEffect(() => {
		if (!updateCaps.canToggleInstallOnQuit || initialUpdatePrefs !== null) return;
		let cancelled = false;
		void loadUpdatePrefs(() => !cancelled);
		return () => {
			cancelled = true;
		};
	}, [updateCaps.canToggleInstallOnQuit, initialUpdatePrefs, loadUpdatePrefs]);

	const handleCheckUpdates = useCallback(async () => {
		if (!updateCaps.canCheckUpdates || !nativeApi || checkingUpdatesRef.current) return;
		checkingUpdatesRef.current = true;
		setIsCheckingUpdates(true);
		try {
			const info = await checkDesktopUpdates(nativeApi);
			if (!mountedRef.current) return;
			if (info.error) {
				setUpdateInfo(null);
				setUpdateFailure("check_updates", info.error);
				showToast(info.error, "warning");
				return;
			}
			setUpdateInfo(info);
			clearUpdateFailureIfMatches("check_updates");
			const hasReportedSkip =
				info.skipVersion !== undefined || typeof info.skippedVersion === "string";
			if (updateCaps.canToggleInstallOnQuit && hasReportedSkip && typeof info.installOnQuit === "boolean") {
				const reportedSkip =
					info.skipVersion !== undefined
						? info.skipVersion
						: (info.skippedVersion?.trim() || null);
				setUpdatePrefs({
					skipVersion: reportedSkip,
					installOnQuit: info.installOnQuit,
				});
				setPrefsLoaded(true);
			}
		} catch (err: unknown) {
			if (!mountedRef.current) return;
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить обновления — данные клиники не затронуты. Нажмите «Повторить».";
			clientLogger.warn("[DesktopResilienceSection] Update check failed", err, {
				module: "DesktopResilienceSection",
			});
			setUpdateInfo(null);
			setUpdateFailure("check_updates", msg);
			showToast(msg, "warning");
		} finally {
			checkingUpdatesRef.current = false;
			if (mountedRef.current) {
				setIsCheckingUpdates(false);
			}
		}
	}, [clearUpdateFailureIfMatches, nativeApi, setUpdateFailure, updateCaps.canCheckUpdates, updateCaps.canToggleInstallOnQuit]);

	const handleToggleInstallOnQuit = useCallback(
		async (nextEnabled: boolean) => {
			if (!updateCaps.canToggleInstallOnQuit || !nativeApi || savingPrefsRef.current) return;
			const previousPrefs = updatePrefs;
			savingPrefsRef.current = true;
			setIsSavingPrefs(true);
			setPendingInstallOnQuit(nextEnabled);
			setUpdatePrefs({
				skipVersion: previousPrefs?.skipVersion ?? null,
				installOnQuit: nextEnabled,
			});
			try {
				const saved = await setDesktopInstallOnQuit(nextEnabled, nativeApi);
				if (!mountedRef.current) return;
				setUpdatePrefs(saved);
				setPrefsLoaded(true);
				setPendingInstallOnQuit(null);
				clearUpdateFailureIfMatches("install_on_quit", "prefs_load");
				showToast(
					saved.installOnQuit
						? "Обновление установится при закрытии программы"
						: "Установка обновлений при закрытии отключена",
					"info",
				);
			} catch (err: unknown) {
				if (!mountedRef.current) return;
				setUpdatePrefs(previousPrefs);
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось сохранить настройку обновлений — значение возвращено к прежнему. Нажмите «Повторить».";
				clientLogger.warn("[DesktopResilienceSection] Failed to persist installOnQuit", err, {
					module: "DesktopResilienceSection",
				});
				setUpdateFailure("install_on_quit", msg);
				showToast(msg, "error");
			} finally {
				savingPrefsRef.current = false;
				if (mountedRef.current) {
					setIsSavingPrefs(false);
				}
			}
		},
		[clearUpdateFailureIfMatches, nativeApi, setUpdateFailure, updateCaps.canToggleInstallOnQuit, updatePrefs],
	);

	const handleResetSkipVersion = useCallback(async () => {
		if (!updateCaps.canResetSkipVersion || !nativeApi || savingPrefsRef.current) return;
		const previousPrefs = updatePrefs;
		const clearedVersion = previousPrefs?.skipVersion?.trim() || "";
		savingPrefsRef.current = true;
		setIsSavingPrefs(true);
		try {
			const saved = await setDesktopSkipVersion(null, nativeApi);
			if (!mountedRef.current) return;
			setUpdatePrefs(saved);
			setPrefsLoaded(true);
			clearUpdateFailureIfMatches("reset_skip");
			setUpdateInfo((prev) =>
				prev && prev.skippedVersion && prev.skippedVersion.trim() === clearedVersion
					? null
					: prev,
			);
			showToast(
				clearedVersion
					? `Пропуск версии ${clearedVersion} снят`
					: "Пропуск версии снят",
				"info",
			);
			if (updateCaps.canCheckUpdates) {
				void handleCheckUpdates();
			}
		} catch (err: unknown) {
			if (!mountedRef.current) return;
			setUpdatePrefs(previousPrefs);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сбросить пропуск версии — данные клиники не затронуты. Нажмите «Повторить».";
			clientLogger.warn("[DesktopResilienceSection] Failed to reset skipped version", err, {
				module: "DesktopResilienceSection",
			});
			setUpdateFailure("reset_skip", msg);
			showToast(msg, "error");
		} finally {
			savingPrefsRef.current = false;
			if (mountedRef.current) {
				setIsSavingPrefs(false);
			}
		}
	}, [
		clearUpdateFailureIfMatches,
		handleCheckUpdates,
		nativeApi,
		setUpdateFailure,
		updateCaps.canCheckUpdates,
		updateCaps.canResetSkipVersion,
		updatePrefs,
	]);

	const handleRetryUpdates = () => {
		if (lastFailedUpdateAction === "prefs_load") {
			void loadUpdatePrefs();
		} else if (lastFailedUpdateAction === "install_on_quit" && pendingInstallOnQuit !== null) {
			void handleToggleInstallOnQuit(pendingInstallOnQuit);
		} else if (lastFailedUpdateAction === "reset_skip") {
			void handleResetSkipVersion();
		} else if (lastFailedUpdateAction === "check_updates") {
			void handleCheckUpdates();
		}
	};

	const fetchJournalText = useCallback(async (): Promise<{ fileName: string; jsonlText: string; entryCount: number } | null> => {
		if (!nativeApi || typeof nativeApi.getDiagnosticJournal !== "function") {
			return null;
		}
		const res = await nativeApi.getDiagnosticJournal({ limit: 200 });
		if (!res || !res.ok) {
			throw new Error("Не удалось прочитать журнал действий.");
		}
		return {
			fileName: res.fileName || "journal-last.jsonl",
			jsonlText: res.jsonlText || "",
			entryCount: res.entryCount || 0,
		};
	}, [nativeApi]);

	const handleCopyJournal = useCallback(async () => {
		setIsExportingJournal(true);
		setDesktopError(null);
		setLastFailedAction(null);
		try {
			const data = await fetchJournalText();
			if (!data) return;
			if (data.entryCount === 0 || !data.jsonlText.trim()) {
				showToast("Журнал пока пуст — новые события появятся при работе программы", "info");
				return;
			}
			const copied = await copyToClinicClipboard(data.jsonlText);
			if (!copied) {
				throw new Error("Не удалось скопировать журнал в буфер обмена.");
			}
			showToast("Журнал действий скопирован без персональных данных", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось скопировать журнал — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Copy diagnostic journal failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("journal_copy");
			showToast(msg, "error");
		} finally {
			setIsExportingJournal(false);
		}
	}, [fetchJournalText]);

	const handleDownloadJournal = useCallback(async () => {
		setIsExportingJournal(true);
		setDesktopError(null);
		setLastFailedAction(null);
		try {
			const data = await fetchJournalText();
			if (!data) return;
			if (data.entryCount === 0 || !data.jsonlText.trim()) {
				showToast("Журнал пока пуст — новые события появятся при работе программы", "info");
				return;
			}
			const blob = new Blob([data.jsonlText], { type: "application/x-ndjson;charset=utf-8" });
			await triggerBrowserBlobDownload(blob, data.fileName);
			showToast("Журнал действий сохранён без персональных данных", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить журнал — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Download diagnostic journal failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("journal_download");
			showToast(msg, "error");
		} finally {
			setIsExportingJournal(false);
		}
	}, [fetchJournalText]);

	const handleRollback = useCallback(async () => {
		if (!nativeApi || typeof nativeApi.rollbackToPreviousVersion !== "function") {
			return;
		}
		setIsRollingBack(true);
		setDesktopError(null);
		setRollbackNotice(null);
		setLastFailedAction(null);
		try {
			const res = await nativeApi.rollbackToPreviousVersion({
				confirmed: true,
				reason: "Ручной возврат к предыдущей версии из настроек",
			});
			if (!res || !res.ok) {
				const errMsg = res?.error || "Не удалось переключить программу на предыдущую версию.";
				setDesktopError(errMsg);
				setLastFailedAction("rollback");
				showToast(errMsg, "warning");
				return;
			}
			const message =
				res.messageRu ||
				"Переключение выполнено. Перезапустите программу, чтобы запустить предыдущую версию.";
			setRollbackNotice(message);
			setRollbackStatus((prev) =>
				prev ? { ...prev, available: false, reasonRu: "Откат уже запланирован — перезапустите программу." } : prev,
			);
			showToast(message, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось переключить версию — данные клиники не затронуты. Попробуйте снова.";
			clientLogger.warn("[DesktopResilienceSection] Manual rollback failed", err, {
				module: "DesktopResilienceSection",
			});
			setDesktopError(msg);
			setLastFailedAction("rollback");
			showToast(msg, "error");
		} finally {
			setIsRollingBack(false);
		}
	}, [nativeApi]);

	const handleRetry = () => {
		if (lastFailedAction === "journal_copy") {
			void handleCopyJournal();
		} else if (lastFailedAction === "journal_download") {
			void handleDownloadJournal();
		} else if (lastFailedAction === "rollback") {
			void handleRollback();
		}
	};

	if (!nativeApi && !initialGraphicsDiagnostics) {
		return null;
	}

	const hasAnyContent =
		Boolean(initialGraphicsDiagnostics) ||
		hasJournalBridge ||
		updateCaps.hasUpdatesSection ||
		showRollbackControl ||
		Boolean(rollbackNotice) ||
		Boolean(desktopError);

	if (!hasAnyContent && typeof nativeApi?.getRuntimeGraphicsDiagnostics !== "function") {
		return null;
	}

	const normalizedSkipVersion =
		updatePrefs?.skipVersion && updatePrefs.skipVersion.trim().length > 0
			? updatePrefs.skipVersion.trim()
			: null;
	const updateStatusView = resolveDesktopUpdateStatusView(updateInfo, normalizedSkipVersion);
	const currentVersionLabel =
		(typeof updateInfo?.currentVersion === "string" &&
			updateInfo.currentVersion.trim() &&
			updateInfo.currentVersion !== "unknown" &&
			updateInfo.currentVersion.trim()) ||
		(nativeApi?.version && nativeApi.version !== "unknown" ? nativeApi.version : null);

	const prevVersionSuffix = rollbackStatus?.previousVersion
		? ` (${rollbackStatus.previousVersion})`
		: "";

	return (
		<div
			className="space-y-2.5 pt-2 border-t border-[var(--line)]"
			data-testid="desktop-resilience-section"
		>
			<GraphicsDiagnosticsBanner initialDiagnostics={initialGraphicsDiagnostics} />

			{rollbackNotice ? (
				<DenteStatusBanner tone="info" message={rollbackNotice} />
			) : null}

			{desktopError ? (
				<DenteStatusBanner
					tone="warning"
					message={desktopError}
					actionLabel={lastFailedAction ? "Повторить" : undefined}
					onAction={lastFailedAction ? handleRetry : undefined}
				/>
			) : null}

			{updateCaps.hasUpdatesSection ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2.5"
					data-testid="desktop-updates-card"
				>
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
						<div className="min-w-0 space-y-0.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
									<RefreshCw className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
									<span>Обновления программы</span>
								</span>
								{currentVersionLabel ? (
									<DenteBadge tone="neutral">{currentVersionLabel}</DenteBadge>
								) : null}
							</div>
							{updateStatusView ? (
								<div className="flex flex-wrap items-center gap-2" data-testid="desktop-update-status-line">
									<DenteBadge tone={updateStatusView.tone}>{updateStatusView.label}</DenteBadge>
								</div>
							) : null}
						</div>
						{updateCaps.canCheckUpdates ? (
							<div className="shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isCheckingUpdates}
									onClick={() => void handleCheckUpdates()}
									leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
									className="w-full sm:w-auto max-md:min-h-[44px]"
									data-testid="btn-desktop-check-updates"
								>
									Проверить обновления
								</DenteButton>
							</div>
						) : null}
					</div>

					{updatesError ? (
						<DenteStatusBanner
							tone="warning"
							message={updatesError}
							actionLabel={lastFailedUpdateAction ? "Повторить" : undefined}
							onAction={lastFailedUpdateAction ? handleRetryUpdates : undefined}
						/>
					) : null}

					{updateCaps.canToggleInstallOnQuit ? (
						<DenteSwitch
							checked={Boolean(updatePrefs?.installOnQuit)}
							onCheckedChange={(checked) => void handleToggleInstallOnQuit(checked)}
							disabled={isSavingPrefs || !prefsLoaded}
							size="sm"
							label="Устанавливать обновления при закрытии программы"
							description="Обновление не прервёт приём — перед установкой сохранится резервная копия."
							testId="switch-desktop-install-on-quit"
						/>
					) : null}

					{normalizedSkipVersion ? (
						<div
							className="pt-2 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
							data-testid="desktop-skipped-version-row"
						>
							<span className="text-xs text-[var(--ink-muted)] break-words">
								Пропущена версия{" "}
								<span className="font-medium text-[var(--ink)]">{normalizedSkipVersion}</span>
							</span>
							{updateCaps.canResetSkipVersion ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isSavingPrefs}
									onClick={() => void handleResetSkipVersion()}
									className="w-full sm:w-auto max-md:min-h-[44px] shrink-0"
									data-testid="btn-desktop-reset-skip-version"
								>
									Сбросить пропуск
								</DenteButton>
							) : null}
						</div>
					) : null}
				</div>
			) : null}

			{hasJournalBridge ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
					data-testid="desktop-journal-export-card"
				>
					<div className="min-w-0 space-y-0.5">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Журнал событий для техподдержки
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug break-words">
							Последние технические события без ФИО, телефонов, диагнозов, ключей и путей с именем пользователя.
						</p>
					</div>
					<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsProblemReportOpen(true)}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-problem-report"
						>
							Сообщить о проблеме
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isExportingJournal}
							onClick={() => void handleCopyJournal()}
							leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-journal-copy"
						>
							Скопировать журнал
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isExportingJournal}
							onClick={() => void handleDownloadJournal()}
							leftIcon={<Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							data-testid="btn-desktop-journal-download"
						>
							Скачать журнал
						</DenteButton>
					</div>
				</div>
			) : null}

			<CbctProblemReportModal
				open={isProblemReportOpen}
				onClose={() => setIsProblemReportOpen(false)}
			/>

			{showRollbackControl ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
					data-testid="desktop-rollback-card"
				>
					<div className="min-w-0 space-y-0.5">
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-xs font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
								<History className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Возврат к предыдущей версии</span>
							</span>
							{rollbackStatus?.previousVersion ? (
								<DenteBadge tone="neutral">{rollbackStatus.previousVersion}</DenteBadge>
							) : null}
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug break-words">
							Если обновление работает нестабильно, вернитесь к прошлой версии{prevVersionSuffix}. Данные клиники не затронуты.
						</p>
					</div>
					<div className="shrink-0">
						<DenteInlineConfirm
							triggerLabel="Вернуться к предыдущей версии"
							confirmLabel="Переключить версию"
							cancelLabel="Отмена"
							question={`Переключить программу на предыдущую версию${prevVersionSuffix}? Данные клиники останутся без изменений.`}
							variant="destructive-ghost"
							size="sm"
							icon={<History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							loading={isRollingBack}
							onConfirm={() => void handleRollback()}
							className="max-md:min-h-[44px]"
							testId="btn-desktop-rollback-version"
						/>
					</div>
				</div>
			) : null}
		</div>
	);
};
