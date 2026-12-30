/**
 * @file StatusBlockOfflineSync.tsx
 * @description Database telemetry and offline queue synchronization block (Mandate 8b <= 120 lines).
 */

import React from "react";
import { Database, HardDrive, QrCode, RefreshCw, Wifi, WifiOff } from "lucide-react";
import type { StatusBlockOfflineSyncProps } from "./headerStatusTypes.js";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";

export function StatusBlockOfflineSync({ status, onClose }: StatusBlockOfflineSyncProps) {
	const { t } = useTranslation("nav");
	const {
		isOnline,
		isReconnecting,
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
		? t("nav.ccServerConnected")
		: isReconnecting
			? t("common.connecting")
			: t("nav.ccServerUnreachable");

	return (
		<div className="dnt-cc-section">
			<div className="dnt-cc-section-header">
				<span className="dnt-cc-section-title">
					<Database size={13} className="text-[var(--primary-text)]" />
					<span>{t("nav.ccServerSyncSection")}</span>
				</span>
				<span
					className={`flex items-center gap-1 text-[10px] font-semibold ${
						isOnline
							? "text-[var(--success,var(--primary-text))]"
							: isReconnecting
								? "text-[var(--warning,#d97706)]"
								: "text-[var(--danger,#ef4444)]"
					}`}
				>
					{isOnline ? (
						<>
							<Wifi size={11} className="shrink-0" /> {t("common.online")}
						</>
					) : isReconnecting ? (
						<>
							<RefreshCw size={11} className="animate-spin shrink-0" /> {t("common.connecting")}
						</>
					) : (
						<>
							<WifiOff size={11} className="shrink-0" /> {t("common.offline")}
						</>
					)}
				</span>
			</div>

			<div className="text-xs text-[var(--ink-muted,var(--muted))] space-y-0.5 mb-1.5">
				<div className="flex items-center justify-between gap-2">
					<span>{t("nav.ccServerLabel")}</span>
					<strong className="text-[var(--ink)] text-right">
						{serverStateText}
					</strong>
				</div>
				<div className="flex items-center justify-between gap-2">
					<span>{t("nav.ccLocalQueueLabel")}</span>
					<strong
						className={
							pendingMutationCount > 0
								? "text-[var(--warning,#d97706)] font-mono tabular-nums"
								: "text-[var(--success,var(--primary-text))] font-mono tabular-nums"
						}
					>
						{t("nav.ccQueueCount", { count: pendingMutationCount })}
					</strong>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2" data-testid="cc-l2-offline-buffer-row">
					<span className="inline-flex items-center gap-1.5 min-w-0">
						<HardDrive size={12} className="text-current shrink-0" />
						<span>{t("nav.ccCardStorageLabel")}</span>
					</span>
					<strong className="text-[var(--ink)] font-mono tabular-nums text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
						<span
							className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${
								l2PatientSnapshotsCount > 0
									? "bg-[var(--primary)]"
									: "bg-[var(--ink-muted,var(--muted))]"
							}`}
						/>
						{t("nav.ccLocalCards", { count: l2PatientSnapshotsCount })}
					</strong>
				</div>
				<div className="flex items-center justify-between gap-2">
					<span>{t("nav.ccLastSyncLabel")}</span>
					<strong className="text-[var(--ink)] font-mono tabular-nums">{formattedLastSync}</strong>
				</div>
			</div>

			<div className="grid grid-cols-2 gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={() => void handleManualSync()}
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 text-[var(--primary-text)] ${isSyncing ? "animate-spin" : ""}`} />}
				>
					{isSyncing ? t("common.syncing") : t("common.syncNow")}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={handleOpenQr}
					data-testid="cc-lan-qr-connect-btn"
					title={t("nav.ccWifiQrTitle")}
					leftIcon={<QrCode className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					{t("nav.ccWifiQrBtn")}
				</DenteButton>
			</div>
		</div>
	);
}
