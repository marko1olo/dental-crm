/**
 * ImagingStageButtons.tsx — Кнопки действий на пустом экране лучевой диагностики
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Camera, Folder, Scan, UploadCloud } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface Props {
	onPickFiles: () => void;
	onPickFolder?: (() => void) | undefined;
	onCaptureCamera?: (() => void) | undefined;
	onOpenRvgCapture?: (() => void) | undefined;
}

export const ImagingStageButtons: React.FC<Props> = ({
	onPickFiles,
	onPickFolder,
	onCaptureCamera,
	onOpenRvgCapture,
}) => {
	return (
		<div className="flex flex-col items-center gap-2.5 w-full pt-1">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				data-testid="btn-empty-state-upload-xray"
				onClick={onPickFiles}
				title="Загрузить снимок RVG, КТ, ОПТГ, DICOM или фотопротокол"
				leftIcon={<UploadCloud size={16} aria-hidden="true" className="text-[var(--primary-text)] shrink-0" />}
			>
				Загрузить снимок
			</DenteButton>

			<div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
				{onPickFolder && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onPickFolder}
						title="Выбрать папку КЛКТ или серию срезов"
						leftIcon={<Folder size={13} className="text-[var(--ink-muted)]" />}
					>
						Папка КТ
					</DenteButton>
				)}

				{onOpenRvgCapture && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenRvgCapture}
						title="Прямой захват с визиографа (Vatech, EzSensor, KaVo)"
						leftIcon={<Scan size={13} className="text-[var(--primary-text)]" />}
					>
						Захват RVG
					</DenteButton>
				)}

				{onCaptureCamera && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onCaptureCamera}
						title="Снимок с веб-камеры или негатоскопа"
						leftIcon={<Camera size={13} className="text-[var(--ink-muted)]" />}
					>
						Камера
					</DenteButton>
				)}
			</div>
		</div>
	);
};
