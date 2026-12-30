import React from "react";
import { Activity, FileText, FileUp, UploadCloud } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { showToast } from "../../GlobalToast.js";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface DicomViewerModalDropzoneProps {
	readonly isDragOver: boolean;
	readonly setIsDragOver: (over: boolean) => void;
	readonly onDrop: (e: React.DragEvent) => void;
	readonly onFileInputClick: () => void;
	readonly onConnectRvg?: (() => void) | undefined;
	readonly onUploadDicom?: (() => void) | undefined;
	readonly onReferToRadiology?: (() => void) | undefined;
	readonly toothFdiCode?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
}

export const DicomViewerModalDropzone: React.FC<DicomViewerModalDropzoneProps> = ({
	isDragOver,
	setIsDragOver,
	onDrop,
	onFileInputClick,
	onConnectRvg,
	onUploadDicom,
	onReferToRadiology,
	toothFdiCode,
	patientName,
	patientId,
}) => {
	return (
		<div
			data-testid="dicom-viewer-dropzone"
			onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
			onDragLeave={() => setIsDragOver(false)}
			onDrop={onDrop}
			onClick={onFileInputClick}
			className={`flex-1 flex flex-col items-center justify-center p-8 m-6 rounded-xl border-2 border-dashed cursor-pointer text-center transition-colors ${
				isDragOver ? "bg-[var(--palette-graphite-800)] border-[var(--primary)]" : "bg-[var(--palette-graphite-950)] border-[var(--palette-graphite-750)]"
			}`}
		>
			<div className="w-16 h-16 rounded-full bg-[rgba(45,212,191,0.12)] border border-[rgba(94,234,212,0.3)] flex items-center justify-center mb-4 text-[var(--palette-teal-300)]">
				<UploadCloud size={32} />
			</div>
			<div className="text-base font-bold text-[var(--palette-graphite-100)] mb-1.5">
				Область загрузки снимка: перетащите файл (RVG / DICOM / PNG / TIFF)
			</div>
			<div className="text-xs text-[var(--palette-graphite-300)] max-w-md leading-relaxed mb-5">
				Открытие снимка в полном разрешении датчика без задержек.
			</div>
			<div className="flex gap-2.5 items-center justify-center flex-wrap" onClick={(e) => e.stopPropagation()}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-dicom-connect-rvg"
					leftIcon={<Activity size={14} className="text-[var(--palette-teal-300)]" />}
					onClick={() => {
						if (onConnectRvg) onConnectRvg();
						else {
							emitClinicEvent("radiology:open-rvg", { toothFdiCode, patientName, patientId });
							showToast("Запуск прямого захвата с визиографа RVG...", "info");
						}
					}}
				>
					Подключить визиограф RVG
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					data-testid="btn-dicom-upload-archive"
					leftIcon={<FileUp size={14} />}
					onClick={() => {
						if (onUploadDicom) onUploadDicom();
						else onFileInputClick();
					}}
				>
					Загрузить DICOM / КТ-архив
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-dicom-referral"
					leftIcon={<FileText size={14} />}
					onClick={() => {
						if (onReferToRadiology) onReferToRadiology();
						else {
							emitClinicEvent("clinical:open-radiology-referral", { toothFdiCode, patientName, patientId });
							showToast("Открытие формы направления на рентген-диагностику", "info");
						}
					}}
				>
					Направить на рентген
				</DenteButton>
			</div>
		</div>
	);
};
