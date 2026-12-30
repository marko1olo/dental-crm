import React from "react";
import { Hand, ZoomIn, ZoomOut } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";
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
		<div
			className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)] p-0.5 shadow-2xs shrink-0 gap-0.5"
			role="group"
			aria-label="Масштаб снимка"
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
		>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]`}
				type="button"
				title="Уменьшить"
				aria-label="Уменьшить снимок"
				onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.max(0.75, Number(((state.zoom || 1) - 0.1).toFixed(2))) }))}
				leftIcon={<ZoomOut size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]`}
				type="button"
				title="Увеличить"
				aria-label="Увеличить снимок"
				onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.min(2.5, Number(((state.zoom || 1) + 0.1).toFixed(2))) }))}
				leftIcon={<ZoomIn size={14} aria-hidden="true" />}
			/>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${is100Percent ? "bg-[var(--palette-graphite-750)] border border-[var(--line-strong)] text-[var(--palette-graphite-100)] font-bold" : "text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]"}`}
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
				className={`${btnBase} ${isPanActive ? "border border-[var(--palette-teal-500)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)] shadow-2xs" : "text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]"}`}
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
