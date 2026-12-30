/**
 * CbctHeaderPatientInfo.tsx — Отображение ФИО пациента и параметров объема КЛКТ (Мандат 8b).
 */

import React from "react";
import { DicomCube3D } from "../../../icons/DentalIcons";
import { formatCompactPatientName } from "../../../copilot/chairside/ChairsideHUDCapsule";
import type { CbctVoxelVolume } from "../../cbctMprMath";

export function formatCompactCbctPatientName(rawName: string): string {
	return formatCompactPatientName(rawName);
}

export interface CbctHeaderPatientInfoProps {
	readonly resolvedPatientName: string;
	readonly loadedSliceCount: number;
	readonly volume: CbctVoxelVolume | null;
}

export const CbctHeaderPatientInfo: React.FC<CbctHeaderPatientInfoProps> = ({
	resolvedPatientName,
	loadedSliceCount,
	volume,
}) => {
	const compactPatientName = formatCompactCbctPatientName(resolvedPatientName);
	const dims = volume?.dimensions;
	const spacing = volume?.spacingMm;
	const metaStr = volume?.isProgressivePreview
		? `Загрузка ${loadedSliceCount} / ${dims?.depth ?? 312} ср.`
		: dims && spacing
			? `${dims.width}×${dims.height}×${dims.depth} · ${spacing.z.toFixed(2)} мм`
			: `${loadedSliceCount} срезов`;
	const mobileMetaStr = volume?.isProgressivePreview
		? `${loadedSliceCount}/${dims?.depth ?? 312} ср.`
		: dims
			? `${dims.width}×${dims.height}×${dims.depth}`
			: `${loadedSliceCount} ср.`;

	return (
		<div className="flex items-center gap-2 min-w-0 flex-1">
			<div className="w-7 h-7 max-sm:w-9 max-sm:h-9 rounded-lg bg-[rgba(94,234,212,0.16)] border border-[rgba(94,234,212,0.45)] flex items-center justify-center text-[var(--palette-teal-200)] flex-shrink-0">
				<DicomCube3D className="w-4 h-4" />
			</div>
			<div className="sm:hidden flex flex-col justify-center min-w-0 leading-tight">
				<span className="text-xs font-semibold text-[var(--ink)] whitespace-nowrap">3D КЛКТ</span>
				<span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap">{mobileMetaStr}</span>
			</div>
			<div className="hidden sm:flex flex-col justify-center min-w-0 flex-1 leading-tight">
				<h2 className="m-0 text-sm font-semibold leading-tight text-[var(--ink)] whitespace-nowrap max-w-full" title={resolvedPatientName}>
					{compactPatientName}
				</h2>
				<p className="m-0 mt-0.5 text-[11px] leading-tight text-[var(--ink-muted)] whitespace-nowrap" data-testid="cbct-header-planning-status">
					{metaStr}
				</p>
			</div>
		</div>
	);
};
