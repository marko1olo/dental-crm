import React from "react";
import { Contrast, Paperclip, RefreshCw, ZoomIn } from "lucide-react";
import { DentalPanoramicArch, DentalForm043 } from "../../icons/DentalIcons";
import { ToothRvgSliders } from "./ToothRvgSliders";
import { DenteButton } from "../../ui";

interface ToothRvgControlsProps {
	toothNumber: number;
	isInverted: boolean;
	contrast: number;
	brightness: number;
	isZoomedApex: boolean;
	onToggleInverted: () => void;
	onToggleZoomApex: () => void;
	onResetFilters: () => void;
	onChangeBrightness: (val: number) => void;
	onChangeContrast: (val: number) => void;
	onOpenFilePicker: () => void;
	onCopyXrayReport: () => void;
	onOpenFullRadiology?: ((toothNumber: number) => void) | undefined;
}

export const ToothRvgControls: React.FC<ToothRvgControlsProps> = ({
	toothNumber,
	isInverted,
	contrast,
	brightness,
	isZoomedApex,
	onToggleInverted,
	onToggleZoomApex,
	onResetFilters,
	onChangeBrightness,
	onChangeContrast,
	onOpenFilePicker,
	onCopyXrayReport,
	onOpenFullRadiology,
}) => {
	return (
		<div className="dente-rvg-controls-col">
			<div className="dente-rvg-btn-group">
				<DenteButton
					variant={isInverted ? "primary" : "secondary"}
					size="sm"
					onClick={onToggleInverted}
					className={`dente-rvg-ctrl-btn ${isInverted ? "active" : ""}`}
					title="Инвертировать цвета (негатив для костных балок)"
					leftIcon={<Contrast size={14} />}
				>
					Негатив
				</DenteButton>

				<DenteButton
					variant={isZoomedApex ? "primary" : "secondary"}
					size="sm"
					onClick={onToggleZoomApex}
					className={`dente-rvg-ctrl-btn ${isZoomedApex ? "active" : ""}`}
					title="Увеличение апекса (лупа корня)"
					leftIcon={<ZoomIn size={14} />}
				>
					Зум апекса
				</DenteButton>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onResetFilters}
					className="dente-rvg-ctrl-btn"
					title="Сбросить фильтры"
					leftIcon={<RefreshCw size={14} />}
				>
					Сброс
				</DenteButton>
			</div>

			<ToothRvgSliders
				brightness={brightness}
				contrast={contrast}
				onChangeBrightness={onChangeBrightness}
				onChangeContrast={onChangeContrast}
			/>

			<div className="dente-rvg-actions-row">
				<DenteButton
					variant="primary"
					size="sm"
					onClick={onOpenFilePicker}
					data-testid="attach-rvg-scan-btn"
					title="Прикрепить прицельный снимок к зубу"
					leftIcon={<Paperclip size={13} />}
				>
					Прикрепить снимок
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onCopyXrayReport}
					leftIcon={<DentalForm043 size={13} />}
				>
					Вставить в карту
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onOpenFullRadiology?.(toothNumber)}
					leftIcon={<DentalPanoramicArch size={13} />}
				>
					Студия снимков...
				</DenteButton>
			</div>
		</div>
	);
};
