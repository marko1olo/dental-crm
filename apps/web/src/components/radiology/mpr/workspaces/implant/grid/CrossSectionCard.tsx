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
	const footerWidthLabel = hasW2 && morphometry
		? `W2: ${morphometry.widthW2Mm.toFixed(1)}`
		: showCrestDeficitW2
			? "W2: <3.0"
			: hasW4 && morphometry
				? `W4: ${morphometry.widthW4Mm.toFixed(1)}`
				: null;

	return (
		<div
			onClick={onClick}
			className={`flex flex-col min-h-0 rounded-lg overflow-hidden transition-all cursor-pointer relative bg-zinc-950 select-none ${
				isActive ? "border-2 border-orange-500 ring-2 ring-orange-500/70 shadow-[0_0_14px_rgba(249,115,22,0.45)]" : "border border-zinc-800 hover:border-zinc-700 bg-zinc-900/60"
			}`}
			data-testid={`cbct-cross-section-card-${sliceIdx}`}
			role="button" tabIndex={0} aria-pressed={isActive}
		>
			<div className={`shrink-0 flex items-center justify-between px-2 py-0.5 border-b text-[11px] ${isActive ? "bg-orange-950/60 border-orange-500/50" : "bg-zinc-900/90 border-zinc-800"}`}>
				<div className="flex items-center gap-1.5 min-w-0">
					<span className={`font-mono font-bold ${isActive ? "text-orange-300" : "text-zinc-200"}`}>Срез {sliceIdx + 1}</span>
					<span className="text-[10px] text-zinc-400 font-mono">({slice.distanceAlongArchMm.toFixed(1)} мм)</span>
				</div>
				<div className="flex items-center gap-1.5">
					<div className="flex items-center gap-1 text-[9px] font-bold font-mono text-zinc-400">
						<span title="Buccal (Щёчная)">B</span><span>•</span><span title="Lingual (Язычная)">L</span>
					</div>
					{fdiTooth && (
						<span className={`text-[10px] font-bold px-1.5 py-0.2 rounded font-mono ${isActive ? "bg-orange-500/25 text-orange-200 border border-orange-500/40" : "bg-zinc-800 text-cyan-300 border border-zinc-700"}`}>
							#{fdiTooth}
						</span>
					)}
					{isActive && <span className="w-2 h-2 rounded-full bg-orange-400 shadow-[0_0_6px_rgba(249,115,22,0.9)] animate-pulse" />}
				</div>
			</div>

			<div className="relative flex-1 min-h-0 max-lg:min-h-[188px] max-h-[220px] flex items-center justify-center bg-black overflow-hidden">
				<canvas ref={canvasRef} className="w-full h-full object-contain pointer-events-none" data-testid={`cbct-cross-canvas-${sliceIdx}`} />
				<span className="absolute bottom-1 left-1.5 text-[9px] font-mono font-bold text-white bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-b-${sliceIdx}`}>B</span>
				<span className="absolute bottom-1 right-1.5 text-[9px] font-mono font-bold text-white bg-black/70 px-1 rounded pointer-events-none" data-testid={`cbct-cross-badge-l-${sliceIdx}`}>L</span>
				{showMorphometry && morphometry?.isDetected && (hasW2 || hasW4 || hasW6 || showCrestDeficitW2) && (
					<div className="absolute top-1 left-1 flex flex-col items-start gap-0.5 pointer-events-none font-mono text-[9px] leading-tight bg-zinc-950/80 px-1.5 py-0.5 rounded border border-zinc-800/80 shadow-xs">
						{hasW2 ? (
							<span className="text-cyan-400">W2: <span className="text-zinc-200 font-semibold">{morphometry.widthW2Mm.toFixed(1)}</span></span>
						) : (
							<span className="text-amber-300">W2: <span className="font-semibold">&lt;3.0</span></span>
						)}
						{hasW4 && (
							<span className="text-emerald-400">W4: <span className="text-zinc-200 font-semibold">{morphometry.widthW4Mm.toFixed(1)}</span></span>
						)}
						{hasW6 && (
							<span className="text-purple-400">W6: <span className="text-zinc-200 font-semibold">{morphometry.widthW6Mm.toFixed(1)}</span></span>
						)}
					</div>
				)}
			</div>

			<div className="shrink-0 px-2 py-0.5 bg-zinc-900/90 border-t border-zinc-800/80 flex items-center justify-between gap-1 text-[10px]">
				<div className="flex items-center gap-1.5 font-mono text-zinc-400 whitespace-nowrap">
					<span>H: <strong className="text-zinc-200">{morphometry?.isDetected && morphometry.heightValid ? morphometry.availableHeightMm.toFixed(1) : "—"}</strong> мм</span>
					{footerWidthLabel && (
						<span className={!isAdequate ? "text-amber-300 font-semibold" : "text-zinc-400"}>
							· {footerWidthLabel} мм
						</span>
					)}
				</div>
				<div className="flex items-center gap-1 shrink-0">
					{!morphometry || !morphometry.isDetected ? <span className="text-zinc-500 text-[9px] font-mono">—</span> : isAdequate ? (
						<span className="text-emerald-400 flex items-center gap-0.5 text-[9px] font-medium" title="Достаточный объем гребня для имплантации">
							<ShieldCheck className="w-3 h-3 text-emerald-400" /><span>Норма</span>
						</span>
					) : (
						<span className="text-amber-400 flex items-center gap-0.5 text-[9px] font-medium" title="Рекомендована аугментация / костная пластика">
							<ShieldAlert className="w-3 h-3 text-amber-400" /><span>Дефицит</span>
						</span>
					)}
				</div>
			</div>
		</div>
	);
};
