import React from "react";
import type { ImagingViewerState } from "../types.js";

export interface ImagingBrightnessContrastSlidersProps {
	readonly imagingViewerState: ImagingViewerState;
	readonly setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
}

export const ImagingBrightnessContrastSliders: React.FC<ImagingBrightnessContrastSlidersProps> = ({
	imagingViewerState,
	setImagingViewerState,
}) => {
	const brightness = imagingViewerState.brightness ?? 1;
	const contrast = imagingViewerState.contrast ?? 1;

	return (
		<div className="viewer-slider-grid flex flex-wrap sm:flex-nowrap items-center gap-3 w-full static pt-1 px-0.5">
			<label className="text-xs font-medium text-[#94a3b8] flex items-center gap-2 flex-1 min-w-[140px]">
				<span className="shrink-0 font-semibold text-[#e2e8f0]">Яркость:</span>
				<input
					min="0.65"
					max="1.45"
					step="0.05"
					type="range"
					className="flex-1 h-1.5 accent-[var(--teal)] cursor-pointer"
					value={brightness}
					onChange={(e) => {
						const val = Number(e.target.value);
						setImagingViewerState((state) => ({ ...state, brightness: val }));
					}}
				/>
				<span className="text-xs text-[#5eead4] font-mono w-9 text-right font-bold">
					{Math.round(brightness * 100)}%
				</span>
			</label>
			<label className="text-xs font-medium text-[#94a3b8] flex items-center gap-2 flex-1 min-w-[140px]">
				<span className="shrink-0 font-semibold text-[#e2e8f0]">Контраст:</span>
				<input
					min="0.75"
					max="1.85"
					step="0.05"
					type="range"
					className="flex-1 h-1.5 accent-[var(--teal)] cursor-pointer"
					value={contrast}
					onChange={(e) => {
						const val = Number(e.target.value);
						setImagingViewerState((state) => ({ ...state, contrast: val }));
					}}
				/>
				<span className="text-xs text-[#5eead4] font-mono w-9 text-right font-bold">
					{Math.round(contrast * 100)}%
				</span>
			</label>
		</div>
	);
};
