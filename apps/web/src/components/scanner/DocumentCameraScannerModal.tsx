/**
 * DocumentCameraScannerModal.tsx
 *
 * Clean root facade modal for live document scanning, aspect-ratio framing,
 * and direct attachment upload to patient medical records.
 */

import React from "react";
import { ScannerAttachmentActions } from "./cameraModal/ScannerAttachmentActions";
import { ScannerCameraViewport } from "./cameraModal/ScannerCameraViewport";
import { renderPresetIcon, ScannerDocumentPresets } from "./cameraModal/ScannerDocumentPresets";
import { ScannerImageControls } from "./cameraModal/ScannerImageControls";
import { useScannerModalState } from "./cameraModal/useScannerModalState";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export interface DocumentCameraScannerModalProps {
	readonly isOpen: boolean;
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly onClose: () => void;
	readonly onAttachmentUploaded?: () => void;
}

export const DocumentCameraScannerModal: React.FC<DocumentCameraScannerModalProps> = ({
	isOpen, patientId, patientName, onClose, onAttachmentUploaded,
}) => {
	const m = useScannerModalState(isOpen, patientId, onClose, onAttachmentUploaded);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={m.handleModalClose}
			title={`Сканирование документов · ${m.preset.shortTitle}`}
			subtitle={patientName ? `Пациент: ${patientName}` : "Прикрепление к электронной медкарте"}
			size="lg"
			testId="document-camera-scanner-modal"
		>
			<div className="flex flex-col rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden">
				<div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-2 bg-[var(--paper-soft)]">
					<span className="flex items-center justify-center text-[var(--primary-text)] shrink-0" aria-hidden="true">
						{renderPresetIcon(m.preset.icon, 18)}
					</span>
					<span className="text-xs font-medium text-[var(--ink-muted)]">{m.preset.shortTitle}</span>
				</div>
				<ScannerDocumentPresets selectedDocType={m.selectedDocType} onSelectDocType={m.setSelectedDocType} availableCameras={m.availableCameras} selectedCameraId={m.selectedCameraId} onSelectCameraId={m.setSelectedCameraId} />
				<ScannerCameraViewport videoRef={m.videoRef} canvasRef={m.canvasRef} fileInputRef={m.fileInputRef} isCapturing={m.isCapturing} cameraError={m.cameraError} preset={m.preset} capturedDataUrl={m.capturedDataUrl} capturedBlob={m.capturedBlob} isDragOver={m.isDragOver} onDragOver={(e) => { e.preventDefault(); m.setIsDragOver(true); }} onDragLeave={(e) => { e.preventDefault(); m.setIsDragOver(false); }} onDrop={(e) => { e.preventDefault(); m.setIsDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) m.processFile(f); }} onFileChange={m.handleFileChange} />
				<ScannerImageControls filterMode={m.filterMode} onFilterChange={m.setFilterMode} ocrSummary={m.ocrSummary} />
				<ScannerAttachmentActions isCapturing={m.isCapturing} cameraError={m.cameraError} rotationDeg={m.rotationDeg} isUploading={m.isUploading} onCapture={m.handleCapture} onRetake={m.handleRetake} onRotate={m.handleRotate} onOpenFile={() => m.fileInputRef.current?.click()} onSaveAttachment={() => void m.handleSaveAttachment()} />
			</div>
		</ResponsiveModalSurface>
	);
};
export default DocumentCameraScannerModal;
