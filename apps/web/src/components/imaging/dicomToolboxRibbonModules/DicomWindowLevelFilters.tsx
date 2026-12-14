/**
 * DicomWindowLevelFilters.tsx — Чекбоксы фильтров рендеринга (сглаживание, резкость, MIP, VR)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { DenteCheckbox } from "../../ui/DenteCheckbox.js";
import type { DicomViewportExtended } from "./types.js";

interface Props {
	viewportState: DicomViewportExtended;
	onViewportChange: (delta: Partial<DicomViewportExtended>) => void;
}

export const DicomWindowLevelFilters: React.FC<Props> = ({
	viewportState,
	onViewportChange,
}) => {
	return (
		<div
			data-theme="dark"
			className="grid grid-cols-2 gap-1.5 bg-[#151e26] text-[#f1f5f9] p-2 rounded-lg border border-[#23303d]"
			style={
				{
					"--paper": "#0f151b",
					"--paper-soft": "#151e26",
					"--ink": "#f1f5f9",
					"--line": "#2d3c4a",
				} as React.CSSProperties
			}
		>
			<DenteCheckbox
				checked={Boolean(viewportState.smooth)}
				onCheckedChange={(checked) => onViewportChange({ smooth: checked })}
				label={<span className="text-xs">Сглаживание</span>}
			/>
			<DenteCheckbox
				checked={viewportState.sharpen > 0}
				onCheckedChange={(checked) => onViewportChange({ sharpen: checked ? 35 : 0 })}
				label={<span className="text-xs">Резкость</span>}
			/>
			<DenteCheckbox
				checked={Boolean(viewportState.mip)}
				onCheckedChange={(checked) => onViewportChange({ mip: checked })}
				label={<span className="text-xs">MIP</span>}
			/>
			<DenteCheckbox
				checked={Boolean(viewportState.maxRes)}
				onCheckedChange={(checked) => onViewportChange({ maxRes: checked })}
				label={<span className="text-xs">Макс. резкость</span>}
			/>
			<DenteCheckbox
				checked={Boolean(viewportState.vr)}
				onCheckedChange={(checked) => onViewportChange({ vr: checked })}
				label={<span className="text-xs">VR (3D)</span>}
			/>
			<DenteCheckbox
				checked={Boolean(viewportState.invert)}
				onCheckedChange={(checked) => onViewportChange({ invert: checked })}
				label={<span className="text-xs">Инверсия</span>}
			/>
		</div>
	);
};
