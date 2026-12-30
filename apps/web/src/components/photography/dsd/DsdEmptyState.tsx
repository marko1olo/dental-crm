import React from 'react';
import { Camera, Upload } from 'lucide-react';
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from '../../ui/DenteButton';

interface DsdEmptyStateProps {
	onUploadClick: () => void;
	onOpenQrClick?: () => void;
}

export const DsdEmptyState: React.FC<DsdEmptyStateProps> = ({
	onUploadClick,
	onOpenQrClick,
}) => {
	const handleQrOpen = () => {
		if (onOpenQrClick) {
			onOpenQrClick();
		} else if (typeof window !== 'undefined') {
			useModalOrchestratorStore.getState().openStudio({ kind: "photo_protocol", mode: "qr" });
		}
	};

	return (
		<div
			data-testid="dsd-empty-state"
			className="flex flex-col items-center justify-center gap-3 p-8 text-center rounded-2xl bg-[var(--paper-soft)] border-2 border-dashed border-[var(--line)] max-w-md w-full mx-4 shadow-xl"
		>
			<div className="w-14 h-14 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center">
				<Camera size={28} />
			</div>
			<div className="flex flex-col gap-1">
				<h4 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0">
					Снимок не загружен
				</h4>
				<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
					Загрузите фото анфас с улыбкой или откройте QR-код для съёмки со смартфона — затем разметьте опорные линии.
				</p>
			</div>
			<div className="flex items-center gap-2 flex-wrap justify-center pt-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={onUploadClick}
					leftIcon={<Upload size={16} />}
					className="text-xs font-bold rounded-xl border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]"
					data-testid="btn-upload-dsd-from-empty"
				>
					Загрузить фото
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={handleQrOpen}
					leftIcon={<Camera size={16} />}
					className="text-xs font-semibold rounded-xl"
					data-testid="btn-dsd-qr-bridge"
				>
					Снять на смартфон (QR)
				</DenteButton>
			</div>
		</div>
	);
};

export default DsdEmptyState;
