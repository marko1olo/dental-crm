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
		? `${heightLabel}×${crestWidth.toFixed(1)} мм`
		: heightLabel
			? `H ${heightLabel} мм`
			: null;

	return (
		<div
			onClick={onClick}
			className={`flex flex-col min-h-0 rounded-lg overflow-hidden transition-all cursor-pointer relative bg-black select-none ${
				isActive ? "border-2 border-[var(--palette-teal-300)] ring-1 ring-[rgba(94,234,212,0.5)] shadow-sm" : "border border-[var(--line)] hover:border-[rgba(94,234,212,0.55)]"
			}`}
			data-testid={`cbct-cross-section-card-${sliceIdx}`}
			role="button" tabIndex={0} aria-pressed={isActive}
		>
			<div className="relative max-lg:h-[224px] max-lg:shrink-0 lg:flex-1 lg:min-h-0 flex items-center justify-center bg-black overflow-hidden">
				<canvas ref={canvasRef} className="w-full h-full max-w-full max-h-full object-contain pointer-events-none" data-testid={`cbct-cross-canvas-${sliceIdx}`} />

				{/* Slim translucent clinical top overlay (90%+ pure X-ray area, clear of right-edge ruler) */}
				<div className="absolute top-1.5 left-1.5 right-3 flex items-center justify-between gap-1.5 pointer-events-none z-10 min-w-0">
					<span className="px-1.5 py-0.5 rounded bg-black/85 text-[10px] leading-tight font-mono text-[#e5eeea] whitespace-nowrap shrink-0">
						{fdiTooth ? `#${fdiTooth} · ` : ""}{slice.distanceAlongArchMm.toFixed(1)} мм
					</span>
					{compactMetric && (
						<span className="px-1.5 py-0.5 rounded bg-black/85 text-[10px] leading-tight font-mono text-[#b7c7c1] whitespace-nowrap shrink-0">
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
