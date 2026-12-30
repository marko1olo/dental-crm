import React from "react";
import { Hand, ZoomIn, ZoomOut } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import type { ImagingViewerState } from "../types.js";

export interface ImagingZoomPanGroupProps {
	readonly imagingViewerState: ImagingViewerState;
	readonly setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
	readonly isPanActive: boolean;
	readonly setIsPanActive: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setIsRulerActive: React.Dispatch<React.SetStateAction<boolean>> | ((active: boolean) => void);
}

export const ImagingZoomPanGroup: React.FC<ImagingZoomPanGroupProps> = ({
	imagingViewerState,
	setImagingViewerState,
	isPanActive,
	setIsPanActive,
	setIsRulerActive,
}) => {
	const btnBase = "h-8 px-2.5 rounded-lg text-xs font-bold transition-colors inline-flex items-center justify-center cursor-pointer shrink-0 bg-transparent border border-transparent";
	const is100Percent = Math.abs((imagingViewerState.zoom || 1) - 1.0) < 0.05;

	return (
		<div className="inline-flex items-center rounded-xl border border-[#26332f] bg-[#141c19] p-0.5 shadow-2xs shrink-0 gap-0.5" role="group" aria-label="Масштаб снимка">
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[#e2e8f0] hover:bg-[#1d2824]`}
				type="button"
				title="Уменьшить"
				aria-label="Уменьшить снимок"
				onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.max(0.75, Number(((state.zoom || 1) - 0.1).toFixed(2))) }))}
				leftIcon={<ZoomOut size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[#e2e8f0] hover:bg-[#1d2824]`}
				type="button"
				title="Увеличить"
				aria-label="Увеличить снимок"
				onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.min(2.5, Number(((state.zoom || 1) + 0.1).toFixed(2))) }))}
				leftIcon={<ZoomIn size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${is100Percent ? "bg-[#1f2d29] border border-[#314640] text-[#f8fafc] font-bold" : "text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1d2824]"}`}
				type="button"
				title="Сбросить масштаб (100%)"
				aria-label="Сбросить масштаб до 100%"
				onClick={() => setImagingViewerState((state) => ({ ...state, zoom: 1.0, pan: { x: 0, y: 0 } }))}
			>
				100%
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isPanActive ? "border border-[var(--palette-teal-500)] bg-[#143d38] text-[#ccfbf1] shadow-2xs" : "text-[#e2e8f0] hover:bg-[#1d2824]"}`}
				type="button"
				title="Панорамирование (перетаскивание снимка)"
				aria-label="Панорамирование снимка"
				aria-pressed={isPanActive}
				onClick={() => {
					setIsPanActive((prev: boolean) => !prev);
					if (!isPanActive) setIsRulerActive(false);
				}}
				leftIcon={<Hand size={14} aria-hidden="true" />}
			/>
		</div>
	);
};
