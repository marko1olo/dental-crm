/**
 * NetworkStatusIndicator.tsx — DENTE CRM Clinic Network Status & Offline Buffer Capsule
 *
 * Компактный индикатор статуса сети и сохранённых локально записей:
 * - Эргономика Apple HIG / Medical Density: высота 32–36px, отсутствие визуального мусора
 * - 4 состояния сети: Онлайн (зеленый), Локальная сеть LAN (янтарный), Офлайн (красный), Синхронизация (анимация)
 * - Счетчик сохранённых приемов, дневников визита и зубных формул в очереди
 * - Быстрая синхронизация при восстановлении связи без потери данных врача
 * - Клик по индикатору открывает панель деталей синхронизации (OfflineSyncGuardModal)
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	Activity,
	AlertTriangle,
	Download,
	RefreshCw,
	Wifi,
	WifiOff,
} from "lucide-react";
import {
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { DenteButton } from "../ui/DenteButton";
import { useAppStore } from "../../store/appStore";
import { useOfflineSync } from "../../hooks/useOfflineSync";
import { resolveConfiguredLanBaseOrigin } from "../../lib/apiAuthFetch";
import {
	type ClinicNetworkModeResolution,
	detectClinicNetworkMode,
} from "../../lib/omniPlatform/environmentDetector";
import {
	exportOfflineDraftsSnapshot,
	type PersistentStorageGuardStatus,
	requestPersistentStorageGuard,
} from "../../lib/omniPlatform/pwaServiceWorkerManager";
import { exportPatientOfflineBackupJson } from "../../pwa/patientOfflineStorage";
import { isLocalOrLanHostname } from "../../utils/networkConnectivity";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import {
	DENTE_OFFLINE_CONFLICT_DIALOG_EVENT,
	OfflineConflictResolutionDialog,
	type OfflineConflictDialogEventDetail,
	type OfflineConflictResolutionSelection,
} from "../offline/OfflineConflictResolutionDialog";
import { OfflineSyncGuardModal } from "./OfflineSyncGuardModal";

export interface NetworkStatusIndicatorProps {
	readonly className?: string | undefined;
	readonly compact?: boolean | undefined;
	readonly onOpenModal?: (() => void) | undefined;
	readonly initialClinicNetwork?: ClinicNetworkModeResolution | null | undefined;
	readonly initialStorageGuard?: PersistentStorageGuardStatus | null | undefined;
}

export const NetworkStatusIndicator: React.FC<NetworkStatusIndicatorProps> = ({
	className = "",
	compact = false,
	onOpenModal,
	initialClinicNetwork = null,
	initialStorageGuard = null,
}) => {
	const [isModalOpen, setIsModalOpen] = useState(false);
	const [syncError, setSyncError] = useState<string | null>(null);
	const [conflictDialogState, setConflictDialogState] =
		useState<OfflineConflictDialogEventDetail | null>(null);
	const [clinicNetwork, setClinicNetwork] = useState<ClinicNetworkModeResolution | null>(
		initialClinicNetwork,
	);
	const [storageGuard, setStorageGuard] = useState<PersistentStorageGuardStatus | null>(
		initialStorageGuard,
	);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleOpenConflictDialog = (event: Event) => {
			if (!(event instanceof CustomEvent)) return;
			const detail: unknown = event.detail;
			if (!detail || typeof detail !== "object") return;
			const rawConflicts = Reflect.get(detail, "conflicts");
			if (!Array.isArray(rawConflicts)) return;
			const rawPatientName = Reflect.get(detail, "patientName");
			const rawAutoMerged = Reflect.get(detail, "autoMergedItems");
			const rawOnResolved = Reflect.get(detail, "onResolved");
			setIsModalOpen(false);
			setConflictDialogState({
				patientName: typeof rawPatientName === "string" ? rawPatientName : undefined,
				autoMergedItems: Array.isArray(rawAutoMerged) ? rawAutoMerged : [],
				conflicts: rawConflicts,
				onResolved: typeof rawOnResolved === "function" ? rawOnResolved : undefined,
			});
		};
		window.addEventListener(DENTE_OFFLINE_CONFLICT_DIALOG_EVENT, handleOpenConflictDialog);
		return () => {
			window.removeEventListener(DENTE_OFFLINE_CONFLICT_DIALOG_EVENT, handleOpenConflictDialog);
		};
	}, []);

	const handleConfirmConflictDialog = useCallback(
		(resolutions: readonly OfflineConflictResolutionSelection[]) => {
			conflictDialogState?.onResolved?.(resolutions);
			setConflictDialogState(null);
		},
		[conflictDialogState],
	);

	const {
		isOnline,
		isLan,
		rttMs,
		isSyncing,
		pendingMutationCount,
		syncNow,
		lastSyncError,
	} = useOfflineSync({
		autoSyncOnReconnect: true,
	});

	useEffect(() => {
		if (typeof window === "undefined") return;
		let cancelled = false;

		const probeClinicRoute = async () => {
			try {
				const configuredLan = resolveConfiguredLanBaseOrigin();
				const currentOrigin =
					window.location?.origin && window.location.origin !== "null"
						? window.location.origin
						: null;
				const currentHost = window.location?.hostname ?? "";
				const isCurrentHostLan = isLocalOrLanHostname(currentHost);
				const lanOrigin = configuredLan ?? (isCurrentHostLan ? currentOrigin : null);
				const cloudOrigin =
					currentOrigin && currentOrigin !== lanOrigin ? currentOrigin : null;
				const nextMode = await detectClinicNetworkMode({
					lanOrigin,
					cloudOrigin,
					timeoutMs: 1500,
				});
				if (!cancelled) {
					setClinicNetwork(nextMode);
				}
			} catch (err: unknown) {
				logger.warn("[NetworkStatusIndicator] detectClinicNetworkMode failed", err);
			}
		};

		void probeClinicRoute();
		const timer = setInterval(() => {
			if (typeof document !== "undefined" && document.hidden) return;
			void probeClinicRoute();
		}, 30000);

		const onOnlineEvent = () => {
			void probeClinicRoute();
		};
		const onOfflineEvent = () => {
			void probeClinicRoute();
		};
		window.addEventListener("online", onOnlineEvent);
		window.addEventListener("offline", onOfflineEvent);

		return () => {
			cancelled = true;
			clearInterval(timer);
			window.removeEventListener("online", onOnlineEvent);
			window.removeEventListener("offline", onOfflineEvent);
		};
	}, []);

	useEffect(() => {
		if (typeof window === "undefined" || initialStorageGuard !== null) return;
		let cancelled = false;
		void requestPersistentStorageGuard()
			.then((status) => {
				if (!cancelled) {
					setStorageGuard(status);
				}
			})
			.catch((err: unknown) => {
				logger.warn("[NetworkStatusIndicator] requestPersistentStorageGuard failed", err);
			});
		return () => {
			cancelled = true;
		};
	}, [initialStorageGuard]);

	const handleExportItpDrafts = useCallback(async () => {
		try {
			const [localSnapshot, patientBackupRaw] = await Promise.all([
				Promise.resolve(exportOfflineDraftsSnapshot()),
				exportPatientOfflineBackupJson(),
			]);
			const patientBackup: unknown = JSON.parse(patientBackupRaw);
			const payload = {
				exportedAtIso: new Date().toISOString(),
				draftsSnapshot: localSnapshot,
				patientOfflineBackup: patientBackup,
			};
			const blob = new Blob([JSON.stringify(payload, null, 2)], {
				type: "application/json",
			});
			const url = URL.createObjectURL(blob);
			try {
				const clinicTimezone = resolveClinicTimeZone(
					useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone,
				);
				const localDate = getClinicTodayYmd(clinicTimezone);
				const anchor = document.createElement("a");
				anchor.href = url;
				anchor.download = `dente-drafts-backup-${localDate}.json`;
				document.body.appendChild(anchor);
				anchor.click();
				document.body.removeChild(anchor);
			} finally {
				URL.revokeObjectURL(url);
			}
			showToast("Резервный файл черновиков сохранён", "success");
		} catch (err: unknown) {
			logger.warn("[NetworkStatusIndicator] Draft export failed", err);
			showToast("Не удалось сохранить резервный файл черновиков", "error");
		}
	}, []);

	// Защита от потери клинических данных врача при закрытии вкладки с неопорожненной очередью
	useEffect(() => {
		if (typeof window === "undefined" || pendingMutationCount <= 0) return;
		const handleBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = "В очереди синхронизации клиники есть неотправленные данные приёма!";
			return e.returnValue;
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => {
			window.removeEventListener("beforeunload", handleBeforeUnload);
		};
	}, [pendingMutationCount]);

	const handleClick = useCallback(() => {
		if (onOpenModal) {
			onOpenModal();
		} else {
			setIsModalOpen(true);
		}
	}, [onOpenModal]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				handleClick();
			}
		},
		[handleClick],
	);

	const handleSyncClick = useCallback(
		async (e: React.MouseEvent) => {
			e.stopPropagation();
			if (!isSyncing && isOnline) {
				setSyncError(null);
				try {
					await syncNow();
				} catch (err) {
					const msg = err instanceof Error ? err.message : "Сбой синхронизации очереди";
					setSyncError(msg);
				}
			}
		},
		[isSyncing, isOnline, syncNow],
	);

	// Determine status visual theme and labels with proper memoization
	const effectiveError = syncError || lastSyncError;
	const effectiveLatencyMs = clinicNetwork?.latencyMs ?? rttMs ?? null;
	const effectiveOffline =
		clinicNetwork !== null ? clinicNetwork.mode === "offline" : !isOnline && !isLan;
	const effectiveLan =
		!effectiveOffline && (clinicNetwork?.mode === "lan_wifi" || isLan);

	const config = useMemo(() => {
		if (isSyncing) {
			return {
				label: "Синхронизация",
				shortLabel: "Синхронизация",
				ariaStatus: "Синхронизация",
				sublabel: `${pendingMutationCount} в очереди`,
				icon: RefreshCw,
				spin: true,
				dotStyle: { background: "var(--primary, #0d9488)" },
			};
		}

		if (effectiveOffline) {
			return {
				label:
					pendingMutationCount > 0
						? `Автономный режим · в очереди: ${pendingMutationCount}`
						: "Автономный режим",
				shortLabel: "Офлайн",
				ariaStatus: "Офлайн · Автономный режим",
				sublabel:
					pendingMutationCount > 0
						? `${pendingMutationCount} сохранено локально`
						: "Буферизация активна",
				icon: WifiOff,
				spin: false,
				dotStyle: { background: "var(--danger-fg, #dc2626)" },
			};
		}

		if (effectiveError) {
			return {
				label: "Ошибка синхронизации",
				shortLabel: "Ошибка сети",
				ariaStatus: "Ошибка синхронизации",
				sublabel: effectiveError,
				icon: AlertTriangle,
				spin: false,
				dotStyle: { background: "var(--warn-fg, #d97706)" },
			};
		}

		if (effectiveLan) {
			return {
				label:
					effectiveLatencyMs !== null
						? `В сети клиники · ${effectiveLatencyMs} мс`
						: "В сети клиники",
				shortLabel: "Сеть клиники",
				ariaStatus: "Сеть клиники",
				sublabel: "Главный компьютер клиники доступен",
				icon: Activity,
				spin: false,
				dotStyle: { background: "var(--primary, #0d9488)" },
			};
		}

		if (clinicNetwork?.mode === "cloud_wan") {
			return {
				label:
					effectiveLatencyMs !== null
						? `Облако · ${effectiveLatencyMs} мс`
						: "Облако",
				shortLabel: "Облако",
				ariaStatus: "Онлайн · Облако",
				sublabel:
					pendingMutationCount > 0
						? `${pendingMutationCount} на отправку`
						: "Связь стабильна",
				icon: Wifi,
				spin: false,
				dotStyle: { background: "var(--ok-fg, #059669)" },
			};
		}

		return {
			label: "Онлайн",
			shortLabel: "Онлайн",
			ariaStatus: "Онлайн",
			sublabel:
				pendingMutationCount > 0
					? `${pendingMutationCount} на отправку`
					: "Связь стабильна",
			icon: Wifi,
			spin: false,
			dotStyle: { background: "var(--ok-fg, #059669)" },
		};
	}, [
		isSyncing,
		effectiveOffline,
		effectiveError,
		effectiveLan,
		effectiveLatencyMs,
		clinicNetwork?.mode,
		pendingMutationCount,
	]);

	const IconComponent = config.icon;
	const showItpExportButton = Boolean(storageGuard?.isIosSafariItpRisk && !compact);

	return (
		<>
			<div className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}>
				<div
					className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] transition-colors cursor-pointer select-none text-xs min-h-[44px] h-11 md:h-8 md:min-h-[32px] shrink-0 whitespace-nowrap hover:border-[var(--line-strong)]"
					onClick={handleClick}
					onKeyDown={handleKeyDown}
					tabIndex={0}
					role="button"
					aria-label={`Статус сети: ${config.ariaStatus}. ${config.sublabel}`}
					data-testid="network-status-indicator"
					title={
						storageGuard?.isIosSafariItpRisk && storageGuard.warningRu
							? storageGuard.warningRu
							: "Нажмите для открытия панели синхронизации клиники"
					}
				>
					{/* Status indicator pulse dot */}
					<span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
						<span
							className="relative inline-flex rounded-full h-2 w-2"
							style={config.dotStyle}
						/>
					</span>

					<IconComponent
						className={`w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)] ${config.spin ? "animate-spin" : ""}`}
						aria-hidden="true"
					/>

					{!compact && (
						<>
							<span className="hidden 2xl:inline font-semibold tracking-tight whitespace-nowrap shrink-0 text-xs">
								{config.label}
							</span>
							<span className="inline 2xl:hidden font-semibold tracking-tight whitespace-nowrap shrink-0 text-xs">
								{config.shortLabel}
							</span>
						</>
					)}

					{pendingMutationCount > 0 && (
						<span
							className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--paper-soft)] text-[var(--ink)] font-mono tabular-nums"
							data-testid="pending-mutation-badge"
						>
							{pendingMutationCount}
						</span>
					)}

					{/* Quick Sync Button if mutations are pending and we are online */}
					{isOnline && pendingMutationCount > 0 && !isSyncing && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleSyncClick}
							className="ml-1 p-1 h-6 rounded-full"
							aria-label="Синхронизировать сейчас"
							data-testid="quick-sync-button"
							title="Синхронизировать очередь прямо сейчас"
							leftIcon={<RefreshCw className="w-3 h-3 text-current" />}
						/>
					)}
				</div>

				{showItpExportButton && (
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<Download />}
						onClick={() => {
							void handleExportItpDrafts();
						}}
						title={storageGuard?.warningRu ?? "Сохранить резервный файл черновиков"}
						data-testid="ios-itp-export-drafts-button"
						className="whitespace-nowrap shrink-0"
					>
						Сохранить черновики
					</DenteButton>
				)}
			</div>

			{/* Guard modal instance if managed internally */}
			{!onOpenModal && (
				<OfflineSyncGuardModal
					isOpen={isModalOpen}
					onClose={() => setIsModalOpen(false)}
					storageGuard={storageGuard}
					onExportItpDrafts={() => {
						void handleExportItpDrafts();
					}}
				/>
			)}

			{conflictDialogState ? (
				<OfflineConflictResolutionDialog
					open={true}
					onClose={() => setConflictDialogState(null)}
					patientName={conflictDialogState.patientName}
					autoMergedItems={conflictDialogState.autoMergedItems}
					conflicts={conflictDialogState.conflicts}
					onConfirm={handleConfirmConflictDialog}
				/>
			) : null}
		</>
	);
};

export default NetworkStatusIndicator;

