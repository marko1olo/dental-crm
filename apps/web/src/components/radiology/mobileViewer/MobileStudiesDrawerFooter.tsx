import { Archive, Camera, UploadCloud } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export const MobileStudiesDrawerFooter: React.FC<{
	onClose: () => void;
	onCaptureCamera?: (() => void) | undefined;
	onPickFiles?: (() => void) | undefined;
	onOpenRadiologyModule?: (() => void) | undefined;
}> = ({ onClose, onCaptureCamera, onPickFiles, onOpenRadiologyModule }) => {
	return (
		<div className="mobile-radiology-drawer-footer">
			{onOpenRadiologyModule && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => {
						onClose();
						onOpenRadiologyModule();
					}}
					className="flex-1 min-h-[46px] rounded-xl bg-[var(--paper-soft)] text-xs font-bold shadow-none"
					data-testid="btn-mobile-sheet-archive"
					leftIcon={<Archive size={16} className="text-[var(--palette-teal-200)]" />}
				>
					<span>Архив</span>
				</DenteButton>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				onClick={() => {
					onClose();
					onCaptureCamera?.();
				}}
				className="flex-1 min-h-[46px] rounded-xl bg-[var(--paper-soft)] text-xs font-bold shadow-none"
				data-testid="btn-mobile-sheet-camera"
				leftIcon={<Camera size={16} className="text-[var(--palette-teal-300)]" />}
			>
				<span>Камера</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="primary"
				onClick={() => {
					onClose();
					onPickFiles?.();
				}}
				className="mobile-radiology-btn-primary flex-1 min-h-[46px] rounded-xl text-xs font-bold shadow-md"
				data-testid="btn-mobile-sheet-upload"
				leftIcon={<UploadCloud size={16} />}
			>
				<span>Загрузить</span>
			</DenteButton>
		</div>
	);
};
