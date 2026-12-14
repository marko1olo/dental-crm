/**
 * DicomWindowLevelSliders.tsx — Слайдеры ширины (WW) и уровня (WL) окна DICOM
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteSlider } from "../../ui/DenteSlider.js";

interface Props {
	windowWidth: number;
	windowCenter: number;
	onViewportChange: (delta: { windowWidth?: number; windowCenter?: number }) => void;
}

export const DicomWindowLevelSliders: React.FC<Props> = ({
	windowWidth,
	windowCenter,
	onViewportChange,
}) => {
	return (
		<div className="space-y-3 mb-2">
			<div className="space-y-1.5">
				<div className="flex items-center justify-between gap-2">
					<span className="text-xs text-[var(--ink-muted)]">Ширина (WW):</span>
					<DenteInput
						type="number"
						min={1}
						max={10000}
						value={String(windowWidth)}
						onChange={(e) => {
							const val = Number.parseInt(e.target.value, 10);
							if (!Number.isNaN(val) && val > 0) onViewportChange({ windowWidth: val });
						}}
						className="w-24 text-right font-mono"
						aria-label="Ширина окна WW"
					/>
				</div>
				<DenteSlider
					ariaLabel="Ползунок ширины окна"
					min={100}
					max={8000}
					step={50}
					value={windowWidth}
					onChange={(val) => onViewportChange({ windowWidth: val })}
					showValueBadge={false}
				/>
			</div>

			<div className="space-y-1.5">
				<div className="flex items-center justify-between gap-2">
					<span className="text-xs text-[var(--ink-muted)]">Уровень (WL):</span>
					<DenteInput
						type="number"
						min={-1000}
						max={3000}
						value={String(windowCenter)}
						onChange={(e) => {
							const val = Number.parseInt(e.target.value, 10);
							if (!Number.isNaN(val)) onViewportChange({ windowCenter: val });
						}}
						className="w-24 text-right font-mono"
						aria-label="Уровень окна WL"
					/>
				</div>
				<DenteSlider
					ariaLabel="Ползунок уровня окна"
					min={-500}
					max={2500}
					step={25}
					value={windowCenter}
					onChange={(val) => onViewportChange({ windowCenter: val })}
					showValueBadge={false}
				/>
			</div>
		</div>
	);
};
