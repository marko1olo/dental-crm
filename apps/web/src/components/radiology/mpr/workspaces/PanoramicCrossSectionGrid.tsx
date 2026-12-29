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
import {
	type MultiCrossSectionItem,
	extractMultiCrossSectionsAroundCenter,
	formatCrossSectionCardLabelRu,
} from "./panoramicGrid/multiCrossSectionExtractor";
import { MultiCrossSectionCard } from "./panoramicGrid/MultiCrossSectionCard";
import { PanoramicCrossSectionToolbar } from "./panoramicGrid/PanoramicCrossSectionToolbar";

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
	readonly sliceCount?: number | undefined;
	readonly onChangeSliceCount?: ((count: number) => void) | undefined;
	readonly sliceThicknessMm?: number | undefined;
	readonly sliceWidthMm?: number | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly stripLayout?: "two_row" | "single_row_desktop" | undefined;
	readonly hideToolbar?: boolean | undefined;
	readonly className?: string | undefined;
}

function resolveGridColsClass(sliceCount: number, stripLayout: "two_row" | "single_row_desktop"): string {
	if (stripLayout === "single_row_desktop") {
		if (sliceCount <= 3) return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 lg:grid-rows-1";
		if (sliceCount === 4) return "grid-cols-2 grid-rows-2 lg:grid-cols-4 lg:grid-rows-1";
		if (sliceCount === 5) return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 lg:grid-rows-1";
		if (sliceCount === 6) return "grid-cols-3 grid-rows-2 lg:grid-cols-6 lg:grid-rows-1";
		if (sliceCount === 7) return "grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 lg:grid-rows-1";
		if (sliceCount <= 9) return "grid-cols-3 grid-rows-3 lg:grid-cols-9 lg:grid-rows-1";
		if (sliceCount <= 12) return "grid-cols-3 grid-rows-4 lg:grid-cols-6 lg:grid-rows-2";
		return "grid-cols-4 grid-rows-4 lg:grid-cols-8 lg:grid-rows-2";
	}
	if (sliceCount <= 4) return "grid-cols-2 grid-rows-2";
	if (sliceCount <= 6) return "grid-cols-2 grid-rows-3 sm:grid-cols-3 sm:grid-rows-2";
	if (sliceCount <= 9) return "grid-cols-3 grid-rows-3";
	if (sliceCount <= 12) return "grid-cols-4 grid-rows-3";
	return "grid-cols-4 grid-rows-4";
}

export const PanoramicCrossSectionGrid: React.FC<PanoramicCrossSectionGridProps> = ({
	volume,
	archCurve,
	activeCrossSection,
	activeCrossSectionIdx = 0,
	crossSections = [],
	onChangeCrossSectionIdx,
	crossSectionStepMm = 1.0,
	onChangeCrossSectionStepMm,
	sliceCount: controlledSliceCount,
	onChangeSliceCount,
	sliceThicknessMm,
	sliceWidthMm,
	windowWidth = 4025,
	windowLevel = 525,
	jawType = "mandible",
	stripLayout = "two_row",
	hideToolbar = false,
	className = "",
}) => {
	const [localSliceCount, setLocalSliceCount] = useState<number>(5);
	const [localStepMm, setLocalStepMm] = useState<number>(crossSectionStepMm || 1.0);
	const activeStep = crossSectionStepMm ?? localStepMm;
	const activeSliceCount = controlledSliceCount ?? localSliceCount;

	const handleStepChange = useCallback(
		(step: number) => {
			setLocalStepMm(step);
			onChangeCrossSectionStepMm?.(step);
		},
		[onChangeCrossSectionStepMm],
	);

	const handleSliceCountChange = useCallback(
		(count: number) => {
			setLocalSliceCount(count);
			onChangeSliceCount?.(count);
		},
		[onChangeSliceCount],
	);

	const centerDistanceMm = useMemo(() => {
		if (activeCrossSection && Number.isFinite(activeCrossSection.distanceAlongArchMm)) {
			return activeCrossSection.distanceAlongArchMm;
		}
		const activeSlice = crossSections[activeCrossSectionIdx];
		if (activeSlice && Number.isFinite(activeSlice.distanceAlongArchMm)) {
			return activeSlice.distanceAlongArchMm;
		}
		const rawLen = archCurve?.totalArcLengthMm;
		return rawLen !== undefined && Number.isFinite(rawLen) && rawLen > 0 ? rawLen * 0.5 : null;
	}, [activeCrossSection, crossSections, activeCrossSectionIdx, archCurve]);

	const multiSliceItems: MultiCrossSectionItem[] = useMemo(() => {
		if (
			volume &&
			!volume.isProgressivePreview &&
			!volume.isDisposed &&
			archCurve &&
			archCurve.splinePointsMm?.length > 1 &&
			centerDistanceMm !== null
		) {
			const resliced = extractMultiCrossSectionsAroundCenter(volume, archCurve, centerDistanceMm, {
				count: activeSliceCount,
				stepMm: activeStep,
				sliceCenterZMm: activeCrossSection?.centerPointMm?.z ?? archCurve.planeZMm ?? -10.0,
				windowWidth,
				windowLevel,
				gamma: 1.50,
				useGpu: true,
				slabThicknessMm: sliceThicknessMm,
				widthMm: sliceWidthMm,
			});
			if (resliced.length > 0) return resliced;
		}

		const firstSlice = crossSections[0];
		if (firstSlice && centerDistanceMm !== null) {
			const safeCount = Math.max(1, Math.min(16, Math.floor(activeSliceCount)));
			const centerIdx = Math.floor((safeCount - 1) / 2);
			return Array.from({ length: safeCount }, (_, i) => {
				const offsetIdx = i - centerIdx;
				const deltaOffsetMm = offsetIdx * activeStep;
				const targetDist = Math.max(0, centerDistanceMm + deltaOffsetMm);
				let bestSlice = firstSlice;
				let minDiff = Infinity;
				for (const s of crossSections) {
					const diff = Math.abs(s.distanceAlongArchMm - targetDist);
					if (diff < minDiff) {
						minDiff = diff;
						bestSlice = s;
					}
				}
				const isCenter = offsetIdx === 0;
				const labelMm = formatCrossSectionCardLabelRu(bestSlice.distanceAlongArchMm, offsetIdx, activeStep, isCenter);
				return { slice: bestSlice, deltaOffsetMm, isCenter, labelMm };
			});
		}
		return [];
	}, [
		volume,
		archCurve,
		centerDistanceMm,
		activeSliceCount,
		activeStep,
		activeCrossSection,
		windowWidth,
		windowLevel,
		sliceThicknessMm,
		sliceWidthMm,
		crossSections,
	]);

	const totalSectionsCount = crossSections.length;
	const handleNavigateCenter = useCallback(
		(delta: number) => {
			if (!onChangeCrossSectionIdx || totalSectionsCount === 0) return;
			onChangeCrossSectionIdx(Math.max(0, Math.min(totalSectionsCount - 1, activeCrossSectionIdx + delta)));
		},
		[onChangeCrossSectionIdx, totalSectionsCount, activeCrossSectionIdx],
	);

	const handleCardClick = useCallback(
		(item: MultiCrossSectionItem) => {
			if (!onChangeCrossSectionIdx || totalSectionsCount === 0) return;
			let chosenIdx = activeCrossSectionIdx;
			let minDiff = Infinity;
			for (let i = 0; i < crossSections.length; i++) {
				const cs = crossSections[i];
				if (!cs) continue;
				const diff = Math.abs(cs.distanceAlongArchMm - item.slice.distanceAlongArchMm);
				if (diff < minDiff) {
					minDiff = diff;
					chosenIdx = i;
				}
			}
			onChangeCrossSectionIdx(chosenIdx);
		},
		[onChangeCrossSectionIdx, totalSectionsCount, crossSections, activeCrossSectionIdx],
	);

	const gridColsClass = resolveGridColsClass(activeSliceCount, stripLayout);
	const emptyMessage =
		!archCurve || !archCurve.splinePointsMm?.length || !Number.isFinite(archCurve.totalArcLengthMm) || archCurve.totalArcLengthMm <= 0
			? "Дуга не построена"
			: "Строим поперечные срезы челюсти";

	return (
		<div
			className={`flex flex-col min-h-0 min-w-0 w-full h-full bg-[var(--paper)] text-[var(--ink)] rounded-md overflow-hidden select-none ${className}`}
			data-testid="cbct-panoramic-cross-section-grid"
		>
			{!hideToolbar && (
				<PanoramicCrossSectionToolbar
					activeStep={activeStep}
					onStepChange={handleStepChange}
					sliceCount={activeSliceCount}
					onSliceCountChange={handleSliceCountChange}
					onNavigateCenter={handleNavigateCenter}
					activeCrossSectionIdx={activeCrossSectionIdx}
					totalSectionsCount={totalSectionsCount}
				/>
			)}
			<div
				className={`flex-1 min-h-0 min-w-0 w-full h-full p-1 grid gap-1 overflow-hidden bg-[var(--paper-soft)] ${gridColsClass}`}
				data-testid="cbct-panoramic-2row-grid-container"
			>
				{multiSliceItems.map((item, idx) => (
					<MultiCrossSectionCard
						key={`cs-multi-${idx}-${item.deltaOffsetMm.toFixed(1)}`}
						item={item}
						indexInGrid={idx}
						archCurve={archCurve}
						jawType={jawType}
						onClick={() => handleCardClick(item)}
					/>
				))}
				{multiSliceItems.length === 0 && (
					<div className="col-span-full row-span-full flex flex-col items-center justify-center text-[var(--ink-muted)] text-xs gap-1.5 p-4">
						<Layers className="w-6 h-6 text-[var(--ink-muted)]" />
						<span>{emptyMessage}</span>
					</div>
				)}
			</div>
		</div>
	);
};
