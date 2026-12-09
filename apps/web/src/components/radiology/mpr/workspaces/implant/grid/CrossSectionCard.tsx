import React, { useRef, useMemo, useEffect } from "react";
import type { CrossSectionSliceData } from "../../../../dentalCurveEngine";
import type { ClinicalImplantSpec, ClinicalImplantPose } from "../implantCatalog";
import { measureCrossSectionRidgeWidths2_4_6 } from "../../../../cbctRidgeCaliperMath";
import { renderCrossSectionToCanvas } from "./CrossSectionCanvasRenderer";

export interface CrossSectionCardProps {
	readonly slice: CrossSectionSliceData;
	readonly sliceIdx: number;
	readonly isActive: boolean;
	readonly onClick: () => void;
	readonly selectedImplant?: ClinicalImplantSpec | undefined;
	readonly implantPose?: ClinicalImplantPose | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly showMorphometry: boolean;
	readonly showGrid: boolean;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly gamma?: number | undefined;
	readonly airCutoffHU?: number | undefined;
	readonly softKnee?: boolean | undefined;
}

export const CrossSectionCard: React.FC<CrossSectionCardProps> = ({
	slice, sliceIdx, isActive, onClick, selectedImplant, implantPose,
	jawType = "mandible", showMorphometry, showGrid, windowWidth, windowLevel, gamma, airCutoffHU, softKnee,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const morphometry = useMemo(() => {
		if (!slice.pixelData || slice.pixelData.length === 0) return null;
		return measureCrossSectionRidgeWidths2_4_6(
			slice.pixelData, slice.widthPx, slice.heightPx, slice.pixelSpacingMm || 0.25, jawType, slice.rawHuData,
		);
	}, [slice, jawType]);

	useEffect(() => {
		if (canvasRef.current) {
			renderCrossSectionToCanvas(canvasRef.current, {
				slice, morphometry, showMorphometry, showGrid, selectedImplant, implantPose, jawType,
				isActive, windowWidth, windowLevel, gamma, airCutoffHU, softKnee,
			});
		}
	}, [slice, morphometry, showMorphometry, showGrid, selectedImplant, implantPose, isActive, windowWidth, windowLevel, gamma, airCutoffHU, softKnee]);

	const fdiTooth = slice.nearestToothFdi;
	const crestWidth = morphometry?.w4Valid && morphometry.widthW4Mm >= 2.8
		? morphometry.widthW4Mm
		: morphometry?.w2Valid && morphometry.widthW2Mm >= 2.8
			? morphometry.widthW2Mm
			: null;
	const heightLabel = morphometry?.heightValid ? morphometry.availableHeightMm.toFixed(1) : null;
	const compactMetric = heightLabel && crestWidth
		? `${heightLabel}×${crestWidth.toFixed(1)}`
		: heightLabel
			? `H ${heightLabel}`
			: null;

	return (
		<div
			onClick={onClick}
			className={`flex flex-col min-h-0 rounded-lg overflow-hidden transition-all cursor-pointer relative bg-black select-none ${
				isActive ? "border-2 border-[var(--primary)] ring-1 ring-[var(--primary)]/50 shadow-sm" : "border border-[var(--line)] hover:border-[var(--primary)]/50"
			}`}
			data-testid={`cbct-cross-section-card-${sliceIdx}`}
			role="button" tabIndex={0} aria-pressed={isActive}
		>
			<div className="relative max-lg:h-[224px] max-lg:shrink-0 lg:flex-1 lg:min-h-0 flex items-center justify-center bg-black overflow-hidden">
				<canvas ref={canvasRef} className="w-full h-full max-w-full max-h-full object-contain pointer-events-none" data-testid={`cbct-cross-canvas-${sliceIdx}`} />

				{/* Slim translucent clinical top overlay (90%+ pure X-ray area) */}
				<div className="absolute top-1 inset-x-1.5 flex items-center justify-between gap-1 pointer-events-none">
					<span className="px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[var(--ink)] whitespace-nowrap">
						{fdiTooth ? `#${fdiTooth} · ` : ""}{slice.distanceAlongArchMm.toFixed(1)} мм
					</span>
					{compactMetric && (
						<span className="px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-[var(--ink-muted)] whitespace-nowrap">
							{compactMetric}
						</span>
					)}
				</div>

				<span className="absolute bottom-1 left-1.5 text-[9px] font-mono font-bold text-white/85 bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-b-${sliceIdx}`}>B</span>
				<span className="absolute bottom-1 right-1.5 text-[9px] font-mono font-bold text-white/85 bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-l-${sliceIdx}`}>L</span>
			</div>
		</div>
	);
};
