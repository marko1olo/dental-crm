/**
 * DENTE CRM — Alveolar Ridge Multi-Cross-Section Grid (Panoramic Workspace)
 * Standards: Planmeca Romexis 3D / Vatech Ez3D-i transverse cross-section array.
 * Mandate 8b: строго <= 120 строк.
 */

import React, { useState, useMemo, useCallback } from "react";
import { Layers } from "lucide-react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { CrossSectionSliceData, DentalArchCurve } from "../../dentalCurveEngine";
import { findArchPointAndNormalAtDistance } from "./panoramicGrid/archDistanceMath";
import { type MultiCrossSectionItem, extractMultiCrossSectionsAroundCenter } from "./panoramicGrid/multiCrossSectionExtractor";
import { MultiCrossSectionCard } from "./panoramicGrid/MultiCrossSectionCard";
import { PanoramicCrossSectionToolbar, type PanoramicSliceCountOption } from "./panoramicGrid/PanoramicCrossSectionToolbar";

export type { MultiCrossSectionItem };
export { findArchPointAndNormalAtDistance, extractMultiCrossSectionsAroundCenter };

export interface PanoramicCrossSectionGridProps {
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly activeCrossSection?: CrossSectionSliceData | null | undefined;
	readonly activeCrossSectionIdx?: number | undefined;
	readonly crossSections?: readonly CrossSectionSliceData[] | undefined;
	readonly onChangeCrossSectionIdx?: ((idx: number) => void) | undefined;
	readonly crossSectionStepMm?: number | undefined;
	readonly onChangeCrossSectionStepMm?: ((step: number) => void) | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly stripLayout?: "two_row" | "single_row_desktop" | undefined;
	readonly className?: string | undefined;
}

export const PanoramicCrossSectionGrid: React.FC<PanoramicCrossSectionGridProps> = ({
	volume, archCurve, activeCrossSection, activeCrossSectionIdx = 0, crossSections = [],
	onChangeCrossSectionIdx, crossSectionStepMm = 1.0, onChangeCrossSectionStepMm,
	windowWidth = 4025, windowLevel = 525, stripLayout = "two_row", className = "",
}) => {
	const [sliceCount, setSliceCount] = useState<PanoramicSliceCountOption>(6);
	const [localStepMm, setLocalStepMm] = useState<number>(crossSectionStepMm || 1.0);
	const activeStep = crossSectionStepMm ?? localStepMm;

	const handleStepChange = useCallback((step: number) => {
		setLocalStepMm(step);
		onChangeCrossSectionStepMm?.(step);
	}, [onChangeCrossSectionStepMm]);

	const centerDistanceMm = useMemo(() => {
		if (activeCrossSection && Number.isFinite(activeCrossSection.distanceAlongArchMm)) return activeCrossSection.distanceAlongArchMm;
		const activeSlice = crossSections[activeCrossSectionIdx];
		if (activeSlice?.distanceAlongArchMm !== undefined) return activeSlice.distanceAlongArchMm;
		return (archCurve?.totalArcLengthMm || 100.0) * 0.5;
	}, [activeCrossSection, crossSections, activeCrossSectionIdx, archCurve]);

	const multiSliceItems: MultiCrossSectionItem[] = useMemo(() => {
		if (volume && !volume.isProgressivePreview && archCurve && archCurve.splinePointsMm?.length > 1 && !volume.isDisposed) {
			const resliced = extractMultiCrossSectionsAroundCenter(volume, archCurve, centerDistanceMm, {
				count: sliceCount, stepMm: activeStep,
				sliceCenterZMm: activeCrossSection?.centerPointMm?.z ?? archCurve.planeZMm ?? -10.0,
				windowWidth, windowLevel, gamma: 1.50, useGpu: true,
			});
			if (resliced.length > 0) return resliced;
		}

		const firstSlice = crossSections[0];
		if (firstSlice) {
			const centerIdx = Math.floor((sliceCount - 1) / 2);
			return Array.from({ length: sliceCount }, (_, i) => {
				const offsetStep = i - centerIdx;
				const deltaOffsetMm = offsetStep * activeStep;
				const targetDist = centerDistanceMm + deltaOffsetMm;
				let bestSlice = firstSlice, minDiff = Infinity;
				for (const s of crossSections) {
					const diff = Math.abs(s.distanceAlongArchMm - targetDist);
					if (diff < minDiff) { minDiff = diff; bestSlice = s; }
				}
				const isCenter = offsetStep === 0;
				const labelMm = isCenter ? "Центр 0.0" : `${deltaOffsetMm > 0 ? "+" : ""}${deltaOffsetMm.toFixed(1)} мм`;
				return { slice: bestSlice, deltaOffsetMm, isCenter, labelMm };
			});
		}
		return [];
	}, [volume, archCurve, centerDistanceMm, sliceCount, activeStep, activeCrossSection, windowWidth, windowLevel, crossSections]);

	const totalSectionsCount = crossSections.length;
	const handleNavigateCenter = useCallback((delta: number) => {
		if (!onChangeCrossSectionIdx || totalSectionsCount === 0) return;
		onChangeCrossSectionIdx(Math.max(0, Math.min(totalSectionsCount - 1, activeCrossSectionIdx + delta)));
	}, [onChangeCrossSectionIdx, totalSectionsCount, activeCrossSectionIdx]);

	const handleCardClick = useCallback((item: MultiCrossSectionItem) => {
		if (!onChangeCrossSectionIdx || totalSectionsCount === 0) return;
		let chosenIdx = activeCrossSectionIdx, minDiff = Infinity;
		for (let i = 0; i < crossSections.length; i++) {
			const cs = crossSections[i];
			if (!cs) continue;
			const diff = Math.abs(cs.distanceAlongArchMm - item.slice.distanceAlongArchMm);
			if (diff < minDiff) { minDiff = diff; chosenIdx = i; }
		}
		onChangeCrossSectionIdx(chosenIdx);
	}, [onChangeCrossSectionIdx, totalSectionsCount, crossSections, activeCrossSectionIdx]);

	const gridColsClass =
		stripLayout === "single_row_desktop"
			? sliceCount === 4
				? "grid-cols-2 grid-rows-2 lg:grid-cols-4 lg:grid-rows-1"
				: sliceCount === 6
					? "grid-cols-3 grid-rows-2 lg:grid-cols-6 lg:grid-rows-1"
					: sliceCount === 9
						? "grid-cols-3 grid-rows-3 lg:grid-cols-9 lg:grid-rows-1"
						: sliceCount === 12
							? "grid-cols-3 grid-rows-4 lg:grid-cols-6 lg:grid-rows-2"
							: "grid-cols-4 grid-rows-4 lg:grid-cols-8 lg:grid-rows-2"
			: sliceCount === 4
				? "grid-cols-2 grid-rows-2"
				: sliceCount === 6
					? "grid-cols-2 grid-rows-3 sm:grid-cols-3 sm:grid-rows-2"
					: sliceCount === 9
						? "grid-cols-3 grid-rows-3"
						: sliceCount === 12
							? "grid-cols-4 grid-rows-3"
							: "grid-cols-4 grid-rows-4";

	return (
		<div className={`flex flex-col min-h-0 min-w-0 w-full h-full bg-[var(--paper)] text-[var(--ink)] rounded-md overflow-hidden select-none ${className}`} data-testid="cbct-panoramic-cross-section-grid">
			<PanoramicCrossSectionToolbar activeStep={activeStep} onStepChange={handleStepChange} sliceCount={sliceCount} onSliceCountChange={setSliceCount} onNavigateCenter={handleNavigateCenter} activeCrossSectionIdx={activeCrossSectionIdx} totalSectionsCount={totalSectionsCount} />
			<div className={`flex-1 min-h-0 min-w-0 w-full h-full p-1 grid gap-1 overflow-hidden bg-[var(--paper-soft)] ${gridColsClass}`} data-testid="cbct-panoramic-2row-grid-container">
				{multiSliceItems.map((item, idx) => (
					<MultiCrossSectionCard key={`cs-multi-${idx}-${item.deltaOffsetMm.toFixed(1)}`} item={item} indexInGrid={idx} onClick={() => handleCardClick(item)} />
				))}
				{multiSliceItems.length === 0 && (
					<div className="col-span-full row-span-full flex flex-col items-center justify-center text-[var(--ink-muted)] text-xs gap-1.5 p-4">
						<Layers className="w-6 h-6 text-[var(--ink-muted)]" />
						<span>Построение поперечных срезов челюсти...</span>
					</div>
				)}
			</div>
		</div>
	);
};
