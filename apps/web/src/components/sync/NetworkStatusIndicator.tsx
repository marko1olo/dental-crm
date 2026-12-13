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
	RefreshCw,
	Wifi,
	WifiOff,
} from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { useOfflineSync } from "../../hooks/useOfflineSync";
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
}

export const NetworkStatusIndicator: React.FC<NetworkStatusIndicatorProps> = ({
	className = "",
	compact = false,
	onOpenModal,
}) => {
	const [isModalOpen, setIsModalOpen] = useState(false);
	const [syncError, setSyncError] = useState<string | null>(null);
	const [conflictDialogState, setConflictDialogState] =
		useState<OfflineConflictDialogEventDetail | null>(null);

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
		isSyncing,
		pendingMutationCount,
		syncNow,
		lastSyncError,
	} = useOfflineSync({
		autoSyncOnReconnect: true,
	});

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

	const config = useMemo(() => {
		if (isSyncing) {
			return {
				label: "Синхронизация",
				sublabel: `${pendingMutationCount} в очереди`,
				bgStyle: {
					background: "var(--teal-soft, rgba(14, 165, 233, 0.1))",
					color: "var(--teal-dark, #0284c7)",
					borderColor: "var(--teal, rgba(14, 165, 233, 0.3))",
				},
				icon: RefreshCw,
				spin: true,
				dotStyle: { background: "var(--teal, #0284c7)" },
			};
		}

		if (!isOnline) {
			return {
				label: "Офлайн-режим",
				sublabel:
					pendingMutationCount > 0
						? `${pendingMutationCount} сохранено локально`
						: "Буферизация активна",
				bgStyle: {
					background: "rgba(239, 68, 68, 0.1)",
					color: "var(--critical, #dc2626)",
					borderColor: "rgba(239, 68, 68, 0.3)",
				},
				icon: WifiOff,
				spin: false,
				dotStyle: { background: "var(--critical, #dc2626)" },
			};
		}

		if (effectiveError) {
			return {
				label: "Ошибка синхронизации",
				sublabel: effectiveError,
				bgStyle: {
					background: "rgba(245, 158, 11, 0.12)",
					color: "var(--warn, #d97706)",
					borderColor: "rgba(245, 158, 11, 0.35)",
				},
				icon: AlertTriangle,
				spin: false,
				dotStyle: { background: "var(--warn, #d97706)" },
			};
		}

		if (isLan) {
			return {
				label: "В сети клиники",
				sublabel: "Главный компьютер клиники доступен",
				bgStyle: {
					background: "var(--paper)",
					color: "var(--ink)",
					borderColor: "var(--line)",
				},
				icon: Activity,
				spin: false,
				dotStyle: { background: "var(--teal, #0d9488)" },
			};
		}

		return {
			label: "Онлайн",
			sublabel:
				pendingMutationCount > 0
					? `${pendingMutationCount} на отправку`
					: "Связь стабильна",
			bgStyle: {
				background: "var(--paper)",
				color: "var(--ink)",
				borderColor: "var(--line)",
			},
			icon: Wifi,
			spin: false,
			dotStyle: { background: "var(--success, #059669)" },
		};
	}, [isSyncing, isOnline, effectiveError, isLan, pendingMutationCount]);

	const IconComponent = config.icon;

	return (
		<>
			<div
				className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg border transition-all cursor-pointer select-none text-xs h-8 min-h-[32px] shrink-0 flex-shrink-0 whitespace-nowrap shadow-2xs hover:border-[var(--line-strong)] ${className}`}
				style={{
					background: "var(--paper)",
					borderColor: "var(--line)",
					color: "var(--ink)",
					boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
				}}
				onClick={handleClick}
				onKeyDown={handleKeyDown}
				tabIndex={0}
				role="button"
				aria-label={`Статус сети: ${config.label}. ${config.sublabel}`}
				data-testid="network-status-indicator"
				title="Нажмите для открытия панели синхронизации клиники"
			>
				{/* Status indicator pulse dot */}
				<span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
					<span
						className="relative inline-flex rounded-full h-2 w-2"
						style={config.dotStyle}
					/>
				</span>

				<IconComponent
					className={`w-3.5 h-3.5 shrink-0 text-[var(--muted)] ${config.spin ? "animate-spin" : ""}`}
					aria-hidden="true"
				/>

				{!compact && (
					<>
						<span className="hidden 2xl:inline font-semibold tracking-tight whitespace-nowrap shrink-0 text-xs">
							{config.label}
						</span>
						<span className="hidden sm:inline 2xl:hidden font-semibold tracking-tight whitespace-nowrap shrink-0 text-xs">
							{isLan ? "Сеть клиники" : config.label}
						</span>
					</>
				)}

				{pendingMutationCount > 0 && (
					<span
						className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[10px] font-bold"
						style={{
							background: "var(--paper-soft, rgba(0, 0, 0, 0.08))",
							color: "inherit",
						}}
						data-testid="pending-mutation-badge"
					>
						{pendingMutationCount}
					</span>
				)}

				{/* Quick Sync Button if mutations are pending and we are online */}
				{isOnline && pendingMutationCount > 0 && !isSyncing && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={handleSyncClick}
						className="ml-1 p-1 h-6 rounded-full"
						aria-label="Синхронизировать сейчас"
						data-testid="quick-sync-button"
						title="Синхронизировать очередь прямо сейчас"
					>
						<RefreshCw className="w-3 h-3 text-current" />
					</DenteButton>
				)}
			</div>

			{/* Guard modal instance if managed internally */}
			{!onOpenModal && (
				<OfflineSyncGuardModal
					isOpen={isModalOpen}
					onClose={() => setIsModalOpen(false)}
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

