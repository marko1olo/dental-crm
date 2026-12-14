import React from "react";
import { DenteSlider } from "../../ui/DenteSlider.js";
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
			<div className="flex-1 min-w-[160px]">
				<DenteSlider
					label="Яркость"
					min={0.65}
					max={1.45}
					step={0.05}
					value={brightness}
					onChange={(val) => setImagingViewerState((state) => ({ ...state, brightness: val }))}
					formatValue={(val) => `${Math.round(val * 100)}%`}
				/>
			</div>
			<div className="flex-1 min-w-[160px]">
				<DenteSlider
					label="Контраст"
					min={0.75}
					max={1.85}
					step={0.05}
					value={contrast}
					onChange={(val) => setImagingViewerState((state) => ({ ...state, contrast: val }))}
					formatValue={(val) => `${Math.round(val * 100)}%`}
				/>
			</div>
		</div>
	);
};
