import { Camera, UploadCloud } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export const MobileStudiesDrawerFooter: React.FC<{
	onClose: () => void;
	onCaptureCamera?: (() => void) | undefined;
	onPickFiles?: (() => void) | undefined;
}> = ({ onClose, onCaptureCamera, onPickFiles }) => {
	return (
		<div className="mobile-radiology-drawer-footer">
			<DenteButton
				type="button"
				variant="secondary"
				onClick={() => {
					onClose();
					onCaptureCamera?.();
				}}
				className="flex-1 min-h-[46px] rounded-xl bg-[var(--paper-soft)] text-xs font-bold shadow-none"
				data-testid="btn-mobile-sheet-camera"
				leftIcon={<Camera size={16} className="text-teal-400" />}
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
