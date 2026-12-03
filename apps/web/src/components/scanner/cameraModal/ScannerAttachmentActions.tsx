/**
 * ScannerAttachmentActions.tsx
 *
 * Transactional action buttons: Shutter release, 90-degree rotate,
 * retake, and Single Primary CTA "Прикрепить к медкарте" (Mandates 8e, 8am).
 */

import React from "react";
import { Camera, Folder, RotateCw, Save } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface ScannerAttachmentActionsProps {
	readonly isCapturing: boolean;
	readonly cameraError: string | null;
	readonly rotationDeg: number;
	readonly isUploading: boolean;
	readonly onCapture: () => void;
	readonly onRetake: () => void;
	readonly onRotate: () => void;
	readonly onOpenFile: () => void;
	readonly onSaveAttachment: () => void;
}

export const ScannerAttachmentActions: React.FC<ScannerAttachmentActionsProps> = ({
	isCapturing,
	cameraError,
	rotationDeg,
	isUploading,
	onCapture,
	onRetake,
	onRotate,
	onOpenFile,
	onSaveAttachment,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-end gap-2 p-4 bg-[var(--paper-soft)] border-t border-[var(--line)]">
			{isCapturing ? (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="lg"
						onClick={onOpenFile}
						leftIcon={<Folder size={14} className="shrink-0" />}
						className="min-w-[44px] rounded-xl text-xs font-bold"
					>
						Файл
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						data-testid="scanner-capture-button"
						onClick={cameraError ? onOpenFile : onCapture}
						leftIcon={cameraError ? <Folder size={15} className="shrink-0" /> : <Camera size={15} className="shrink-0" />}
						className="min-w-[44px] rounded-xl px-5 text-xs font-bold shadow-md"
					>
						{cameraError ? "Выбрать файл" : "Сфотографировать"}
					</DenteButton>
				</>
			) : (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="lg"
						onClick={onRotate}
						leftIcon={<RotateCw size={14} className="shrink-0" />}
						className="min-w-[44px] rounded-xl text-xs font-semibold"
						title="Повернуть на 90 градусов"
					>
						{`${rotationDeg}°`}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="lg"
						onClick={onRetake}
						className="min-w-[44px] rounded-xl text-xs font-bold"
					>
						Переснять
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						data-testid="scanner-save-attachment-button"
						onClick={onSaveAttachment}
						leftIcon={<Save size={14} className="shrink-0" />}
						className="min-w-[44px] rounded-xl px-5 text-xs font-bold shadow-md"
					>
						{isUploading ? "Сохраняю…" : "Прикрепить к медкарте"}
					</DenteButton>
				</>
			)}
		</div>
	);
};
export default ScannerAttachmentActions;
