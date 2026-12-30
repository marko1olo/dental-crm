import React from "react";
import { FlipHorizontal, RotateCcw, RotateCw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import type { ImagingViewerState } from "../types.js";

export interface ImagingOrientationGroupProps {
	readonly imagingViewerState: ImagingViewerState;
	readonly setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
}

export const ImagingOrientationGroup: React.FC<ImagingOrientationGroupProps> = ({
	imagingViewerState,
	setImagingViewerState,
}) => {
	const btnBase = "h-8 px-2.5 rounded-lg text-xs font-bold transition-colors inline-flex items-center justify-center cursor-pointer shrink-0 bg-transparent border border-transparent";
	const isFlipped = Boolean(imagingViewerState.flipHorizontal);

	return (
		<div className="inline-flex items-center rounded-xl border border-[#26332f] bg-[#141c19] p-0.5 shadow-2xs shrink-0 gap-0.5" role="group" aria-label="Ориентация и поворот">
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[#e2e8f0] hover:bg-[#1d2824]`}
				type="button"
				title="Повернуть влево"
				aria-label="Повернуть снимок влево"
				onClick={() => setImagingViewerState((state) => ({ ...state, rotationDeg: (state.rotationDeg || 0) - 90 }))}
				leftIcon={<RotateCcw size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[#e2e8f0] hover:bg-[#1d2824]`}
				type="button"
				title="Повернуть вправо"
				aria-label="Повернуть снимок вправо"
				onClick={() => setImagingViewerState((state) => ({ ...state, rotationDeg: (state.rotationDeg || 0) + 90 }))}
				leftIcon={<RotateCw size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isFlipped ? "border border-[var(--palette-teal-500)] bg-[#143d38] text-[#ccfbf1] shadow-2xs" : "text-[#e2e8f0] hover:bg-[#1d2824]"}`}
				type="button"
				title="Зеркально"
				aria-label="Зеркально отразить снимок"
				aria-pressed={isFlipped}
				onClick={() => setImagingViewerState((state) => ({ ...state, flipHorizontal: !state.flipHorizontal }))}
				leftIcon={<FlipHorizontal size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1d2824]`}
				type="button"
				title="Повернуть на 180°"
				aria-label="Повернуть снимок на 180 градусов"
				onClick={() => setImagingViewerState((state) => ({ ...state, rotationDeg: ((state.rotationDeg || 0) + 180) % 360 }))}
			>
				180°
			</DenteButton>
		</div>
	);
};
