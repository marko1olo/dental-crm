/**
 * DicomImportManagerModal.tsx — Модальное окно автодетекта КТ и очередей томографов (Мандат 8b <= 120 строк).
 */

import React from "react";
import { RefreshCw } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	type PendingStudyItem,
	type DicomImportManagerModalProps,
	useDicomImportManager,
	DicomImportTabs,
	DicomStudiesList,
	DicomImportSettingsTab,
} from "./dicomImportModal";

export type { PendingStudyItem, DicomImportManagerModalProps };

export function formatLastScanAtLabel(
	isoStr: string | null | undefined,
	clinicTimezone: string,
): string {
	if (!isoStr) return "Не проводилось";
	try {
		const parsed = new Date(isoStr);
		if (Number.isNaN(parsed.getTime())) return "Не проводилось";
		return formatInClinicTz(parsed, clinicTimezone, "DD.MM.YYYY HH:mm");
	} catch (err) {
		clientLogger.warn("[DicomImportManagerModal] Invalid lastScanAt", { isoStr, err });
		return "Не проводилось";
	}
}

export const DicomImportManagerModal: React.FC<DicomImportManagerModalProps> = ({
	isOpen,
	onClose,
	onStudyBound,
	clinicTimezone,
}) => {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	const {
		activeTab, setActiveTab, studies, daemonStatus, isLoading, loadError, isScanning,
		isTogglingDaemon, isSavingConfig, actionPendingId,
		loadData, handleScanNow, handleBindPatient, handleDismiss,
		handleToggleDaemon, handleSaveDaemonConfig,
	} = useDicomImportManager(isOpen, onStudyBound);

	const pendingStudies = studies.filter((s) => s.bindingStatus === "pending_review");
	const unassignedStudies = studies.filter((s) => s.bindingStatus === "unassigned");
	const lastScanLabel = formatLastScanAtLabel(daemonStatus?.lastScanAt, resolvedClinicTz);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Автодетект КТ и очередей томографов"
			subtitle="Наблюдение за папками аппаратов КЛКТ с автопривязкой к карте"
			size="xl"
			testId="dicom-import-manager-modal"
			headerActions={
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					loading={isScanning}
					onClick={handleScanNow}
					data-testid="btn-dicom-daemon-scan-now"
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isScanning ? "animate-spin" : ""}`} />}
				>
					{isScanning ? "Сканируем" : "Сканировать сейчас"}
				</DenteButton>
			}
			footer={
				<div className="w-full flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Последнее сканирование: {lastScanLabel}</span>
				</div>
			}
		>
			<div className="flex flex-col overflow-hidden -mx-6 -my-5">
			<DicomImportTabs
				activeTab={activeTab}
				onTabChange={setActiveTab}
				pendingCount={pendingStudies.length}
				unassignedCount={unassignedStudies.length}
			/>

			<div className="flex-1 overflow-y-auto p-6 space-y-4">
				{loadError && !isLoading ? (
					<div
						className="p-3.5 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-3 text-xs"
						role="alert"
						data-testid="dicom-import-load-error"
					>
						<span>{loadError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadData()}
							data-testid="btn-dicom-import-retry"
						>
							Повторить
						</DenteButton>
					</div>
				) : null}
				{isLoading ? (
					<div className="flex flex-col items-center justify-center py-12 space-y-2 opacity-60">
						<RefreshCw className="w-6 h-6 animate-spin" />
						<span className="text-xs">Загружаем очередь КТ</span>
					</div>
				) : activeTab === "pending" ? (
					<DicomStudiesList mode="pending" studies={pendingStudies} actionPendingId={actionPendingId} onBind={handleBindPatient} onDismiss={handleDismiss} />
				) : activeTab === "unassigned" ? (
					<DicomStudiesList mode="unassigned" studies={unassignedStudies} actionPendingId={actionPendingId} onBind={handleBindPatient} onDismiss={handleDismiss} />
				) : (
					<DicomImportSettingsTab
						daemonStatus={daemonStatus}
						isTogglingDaemon={isTogglingDaemon}
						isSavingConfig={isSavingConfig}
						onToggleDaemon={() => void handleToggleDaemon()}
						onSaveConfig={(config) => void handleSaveDaemonConfig(config)}
					/>
				)}
			</div>
			</div>
		</ResponsiveModalSurface>
	);
};
