import React, { useRef, useMemo, useEffect } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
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
				slice, morphometry, showMorphometry, showGrid, selectedImplant, implantPose,
				isActive, windowWidth, windowLevel, gamma, airCutoffHU, softKnee,
			});
		}
	}, [slice, morphometry, showMorphometry, showGrid, selectedImplant, implantPose, isActive, windowWidth, windowLevel, gamma, airCutoffHU, softKnee]);

	const fdiTooth = slice.nearestToothFdi;
	const isAdequate = morphometry?.isAdequate ?? true;
	const hasW2 = Boolean(morphometry?.w2Valid && morphometry.widthW2Mm >= 2.8);
	const hasW4 = Boolean(morphometry?.w4Valid && morphometry.widthW4Mm >= 2.8);
	const hasW6 = Boolean(morphometry?.w6Valid && morphometry.widthW6Mm >= 2.8);
	const showCrestDeficitW2 = Boolean(morphometry?.isDetected && !hasW2);
	const footerWidthLabel = [
		hasW2 && morphometry ? `W2:${morphometry.widthW2Mm.toFixed(1)}` : showCrestDeficitW2 ? "W2:<3.0" : null,
		hasW4 && morphometry ? `W4:${morphometry.widthW4Mm.toFixed(1)}` : null,
		hasW6 && morphometry ? `W6:${morphometry.widthW6Mm.toFixed(1)}` : null,
	]
		.filter((v): v is string => Boolean(v))
		.join(" • ");

	return (
		<div
			onClick={onClick}
			className={`flex flex-col min-h-0 rounded-lg overflow-hidden transition-all cursor-pointer relative bg-[var(--paper)] select-none ${
				isActive ? "border-2 border-[var(--primary)] ring-1 ring-[var(--primary)]/50 shadow-sm" : "border border-[var(--line)] hover:border-[var(--primary)]/50"
			}`}
			data-testid={`cbct-cross-section-card-${sliceIdx}`}
			role="button" tabIndex={0} aria-pressed={isActive}
		>
			<div className={`shrink-0 flex items-center justify-between px-2 py-0.5 border-b text-[11px] ${isActive ? "bg-[var(--primary)]/10 border-[var(--primary)]/40" : "bg-[var(--paper-soft)] border-[var(--line)]"}`}>
				<div className="flex items-center gap-1.5 min-w-0">
					<span className={`font-mono font-semibold ${isActive ? "text-[var(--primary)]" : "text-[var(--ink)]"}`}>Срез {sliceIdx + 1}</span>
					<span className="text-[10px] text-[var(--ink-muted)] font-mono">({slice.distanceAlongArchMm.toFixed(1)} мм)</span>
				</div>
				<div className="flex items-center gap-1.5">
					<div className="flex items-center gap-1 text-[9px] font-bold font-mono text-[var(--ink-muted)]">
						<span title="Щёчная сторона">B</span><span>•</span><span title="Язычная сторона">L</span>
					</div>
					{fdiTooth && (
						<span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded font-mono ${isActive ? "bg-[var(--primary)] text-white" : "bg-[var(--paper)] text-[var(--primary)] border border-[var(--line)]"}`}>
							#{fdiTooth}
						</span>
					)}
					{isActive && <span className="w-2 h-2 rounded-full bg-[var(--primary)]" />}
				</div>
			</div>

			<div className="relative max-lg:h-[224px] max-lg:shrink-0 lg:flex-1 lg:min-h-0 flex items-center justify-center bg-black overflow-hidden">
				<canvas ref={canvasRef} className="w-full h-full max-w-full max-h-full object-contain pointer-events-none" data-testid={`cbct-cross-canvas-${sliceIdx}`} />
				<span className="absolute bottom-1 left-1.5 text-[9px] font-mono font-bold text-white bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-b-${sliceIdx}`}>B</span>
				<span className="absolute bottom-1 right-1.5 text-[9px] font-mono font-bold text-white bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-l-${sliceIdx}`}>L</span>
			</div>

			<div className="shrink-0 px-2 py-1 bg-[var(--paper-soft)] border-t border-[var(--line)] flex flex-col gap-0.5 text-[10px]">
				<div className="flex items-center justify-between gap-1 font-mono text-[var(--ink-muted)]">
					<span>H: <strong className="text-[var(--ink)]">{morphometry?.heightValid ? morphometry.availableHeightMm.toFixed(1) : "—"}</strong> мм</span>
					<div className="flex items-center gap-1 shrink-0 font-sans">
						{!morphometry || !morphometry.isDetected ? (
							<span className="text-[var(--ink-muted)] text-[9px] font-medium">Вне гребня</span>
						) : isAdequate ? (
							<span className="text-[var(--success)] flex items-center gap-0.5 text-[9px] font-medium" title="Достаточный объем гребня для имплантации">
								<ShieldCheck className="w-3 h-3" /><span>Норма</span>
							</span>
						) : (
							<span className="text-[var(--warning)] flex items-center gap-0.5 text-[9px] font-medium" title="Рекомендована аугментация / костная пластика">
								<ShieldAlert className="w-3 h-3" /><span>Дефицит</span>
							</span>
						)}
					</div>
				</div>
				{footerWidthLabel && (
					<div className={`font-mono text-[9.5px] leading-tight ${!isAdequate ? "text-[var(--warning)] font-semibold" : "text-[var(--ink-muted)]"}`}>
						{footerWidthLabel} мм
					</div>
				)}
			</div>
		</div>
	);
};
