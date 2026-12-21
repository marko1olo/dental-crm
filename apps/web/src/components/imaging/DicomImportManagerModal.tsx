/**
 * DicomImportManagerModal.tsx — Модальное окно автодетекта КТ и очередей томографов (Мандат 8b <= 120 строк).
 */

import React from "react";
import { RefreshCw } from "lucide-react";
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

export const DicomImportManagerModal: React.FC<DicomImportManagerModalProps> = ({
	isOpen,
	onClose,
	onStudyBound,
}) => {
	const {
		activeTab, setActiveTab, studies, daemonStatus, isLoading, isScanning,
		isTogglingDaemon, isSavingConfig, actionPendingId,
		handleScanNow, handleBindPatient, handleDismiss,
		handleToggleDaemon, handleSaveDaemonConfig,
	} = useDicomImportManager(isOpen, onStudyBound);

	const pendingStudies = studies.filter((s) => s.bindingStatus === "pending_review");
	const unassignedStudies = studies.filter((s) => s.bindingStatus === "unassigned");

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Автодетект КТ и очередей томографов"
			subtitle="Мониторинг папок Vatech, Planmeca, Sidexis, KaVo с автопривязкой к карте"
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
					{isScanning ? "Сканирование..." : "Сканировать сейчас"}
				</DenteButton>
			}
			footer={
				<div className="w-full flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Последнее сканирование: {daemonStatus?.lastScanAt ? new Date(daemonStatus.lastScanAt).toLocaleTimeString() : "Не проводилось"}</span>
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
				{isLoading ? (
					<div className="flex flex-col items-center justify-center py-12 space-y-2 opacity-60">
						<RefreshCw className="w-6 h-6 animate-spin" />
						<span className="text-xs">Загрузка очереди КТ...</span>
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
