/**
 * @file StatusBlockOfflineSync.tsx
 * @description Database telemetry and offline queue synchronization block (Mandate 8b <= 120 lines).
 */

import React from "react";
import { Database, HardDrive, QrCode, RefreshCw, Wifi, WifiOff } from "lucide-react";
import type { StatusBlockOfflineSyncProps } from "./headerStatusTypes.js";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function StatusBlockOfflineSync({ status, onClose }: StatusBlockOfflineSyncProps) {
	const {
		isOnline,
		isReconnecting,
		syncLatencyMs,
		isSyncing,
		pendingMutationCount,
		l2PatientSnapshotsCount,
		formattedLastSync,
		handleManualSync,
	} = status;

	const handleOpenQr = () => {
		onClose();
		if (typeof window !== "undefined") {
			emitClinicEvent("ui:open-lan-qr");
		}
	};

	const serverStateText = isOnline
		? "Подключено"
		: isReconnecting
			? "Подключение"
			: "Нет связи с сервером";

	return (
		<div className="dnt-cc-section">
			<div className="dnt-cc-section-header">
				<span className="dnt-cc-section-title">
					<Database size={13} className="text-[var(--primary)]" />
					<span>Сервер и синхронизация</span>
				</span>
				<span
					className={`flex items-center gap-1 text-[10px] font-semibold ${
						isOnline
							? "text-[var(--success,var(--primary))]"
							: isReconnecting
								? "text-[var(--warning,#d97706)]"
								: "text-[var(--danger,#ef4444)]"
					}`}
				>
					{isOnline ? (
						<>
							<Wifi size={11} className="shrink-0" /> В сети
						</>
					) : isReconnecting ? (
						<>
							<RefreshCw size={11} className="animate-spin shrink-0" /> Подключение
						</>
					) : (
						<>
							<WifiOff size={11} className="shrink-0" /> Офлайн
						</>
					)}
				</span>
			</div>

			<div className="text-xs text-[var(--ink-muted,var(--muted))] space-y-0.5 mb-1.5">
				<div className="flex items-center justify-between gap-2">
					<span>Сервер клиники:</span>
					<strong className="text-[var(--ink)] text-right">
						{serverStateText}
					</strong>
				</div>
				<div className="flex items-center justify-between gap-2">
					<span>Локальная очередь отправки:</span>
					<strong
						className={
							pendingMutationCount > 0
								? "text-[var(--warning,#d97706)] font-mono tabular-nums"
								: "text-[var(--success,var(--primary))] font-mono tabular-nums"
						}
					>
						{pendingMutationCount > 0 ? `${pendingMutationCount} в очереди` : "0 в очереди"}
					</strong>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2" data-testid="cc-l2-offline-buffer-row">
					<span className="inline-flex items-center gap-1.5 min-w-0">
						<HardDrive size={12} className="text-current shrink-0" />
						<span>Хранилище карты:</span>
					</span>
					<strong className="text-[var(--ink)] font-mono tabular-nums text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
						<span
							className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${
								l2PatientSnapshotsCount > 0
									? "bg-[var(--primary)]"
									: "bg-[var(--ink-muted,var(--muted))]"
							}`}
						/>
						{`Локально: ${l2PatientSnapshotsCount} карт`}
					</strong>
				</div>
				<div className="flex items-center justify-between gap-2">
					<span>Последняя синхронизация:</span>
					<strong className="text-[var(--ink)] font-mono tabular-nums">{formattedLastSync}</strong>
				</div>
			</div>

			<div className="grid grid-cols-2 gap-2">
				<button
					type="button"
					onClick={() => void handleManualSync()}
					className="w-full h-9 min-h-[40px] md:min-h-[34px] md:h-[34px] px-2.5 rounded-lg text-xs font-medium bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] hover:bg-[var(--paper-soft)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
				>
					<RefreshCw size={13} className={isSyncing ? "animate-spin shrink-0 text-[var(--primary)]" : "shrink-0 text-[var(--primary)]"} />
					<span>{isSyncing ? "Синхр..." : "Синхронизация"}</span>
				</button>

				<button
					type="button"
					onClick={handleOpenQr}
					className="w-full h-9 min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg text-xs font-medium bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] hover:bg-[var(--paper-soft)] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
					data-testid="cc-lan-qr-connect-btn"
					title="Подключить телефон или планшет врача у кресла по Wi-Fi"
				>
					<QrCode size={13} className="text-[var(--primary)] shrink-0" />
					<span>Wi-Fi (QR)</span>
				</button>
			</div>
		</div>
	);
}
