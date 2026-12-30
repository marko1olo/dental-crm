/**
 * DicomWindowLevelFilters.tsx — Чекбоксы фильтров рендеринга (сглаживание, резкость, MIP, VR)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { DenteCheckbox } from "../../ui/DenteCheckbox.js";
import type { DicomViewportExtended } from "./types.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";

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
			data-radiology-darkroom="true"
			data-theme="dark"
			className="grid grid-cols-2 gap-1.5 bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-100)] p-2 rounded-lg border border-[var(--palette-graphite-750)]"
			style={DARKROOM_TOKEN_SCOPE}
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
