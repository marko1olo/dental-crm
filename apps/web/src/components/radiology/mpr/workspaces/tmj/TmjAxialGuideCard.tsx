/**
 * TmjAxialGuideCard.tsx — Аксиальный ориентир головки мыщелка ВНЧС (Oraxis CT 0.4.9).
 *
 * Показывает локальный аксиальный срез с 9 пронумерованными жёлтыми секущими линиями (1..9, лат..мед.),
 * ручкой поворота угла оси мыщелка, вертикальной шкалой высоты и переходом кликом к точке.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import {
	TMJ_OBLIQUE_DEFAULTS,
	computeObliqueCondyleCutLines,
	computeYawFromAxialGuidePointer,
	extractTmjAxialGuideSlice,
	type TmjObliqueSide,
} from "../../cbctTmjObliqueMath";
import { DenteButton } from "../../../../ui";

export interface TmjAxialGuideCardProps {
	readonly volume: CbctVoxelVolume;
	readonly side: TmjObliqueSide;
	readonly seedMm: Point3D;
	readonly axisYawDeg: number;
	readonly sliceStepMm: number;
	readonly activeSliceIndex: number;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly isMirrored?: boolean | undefined;
	readonly minZMm: number;
	readonly maxZMm: number;
	readonly onPickPoint: (next: Point3D) => void;
	readonly onChangeYawDeg: (nextYawDeg: number) => void;
	readonly onSelectSliceIndex: (index: number) => void;
	readonly onFocusSide: () => void;
}

const AXIAL_GUIDE_FOV_MM = TMJ_OBLIQUE_DEFAULTS.axialGuideFovMm;
const SCALE_BAR_MM = 10;

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

export const TmjAxialGuideCard: React.FC<TmjAxialGuideCardProps> = ({
	volume,
	side,
	seedMm,
	axisYawDeg,
	sliceStepMm,
	activeSliceIndex,
	windowWidth,
	windowLevel,
	isMirrored = false,
	minZMm,
	maxZMm,
	onPickPoint,
	onChangeYawDeg,
	onSelectSliceIndex,
	onFocusSide,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [isRotating, setIsRotating] = useState(false);

	const cutLines = useMemo(
		() =>
			computeObliqueCondyleCutLines({
				side,
				axisYawDeg,
				sliceCount: TMJ_OBLIQUE_DEFAULTS.sliceCount,
				sliceStepMm,
				fovMm: AXIAL_GUIDE_FOV_MM,
				isFlippedY: volume.isFlippedY,
			}),
		[side, axisYawDeg, sliceStepMm, volume.isFlippedY],
	);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !volume.data || volume.isDisposed) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const slice = extractTmjAxialGuideSlice(volume, {
			side,
			centerMm: seedMm,
			fovMm: AXIAL_GUIDE_FOV_MM,
			outputSizePx: TMJ_OBLIQUE_DEFAULTS.axialGuideSizePx,
			windowWidth,
			windowLevel,
		});
		if (canvas.width !== slice.widthPx || canvas.height !== slice.heightPx) {
			canvas.width = slice.widthPx;
			canvas.height = slice.heightPx;
		}
		const imgData = ctx.createImageData(slice.widthPx, slice.heightPx);
		imgData.data.set(slice.data);
		ctx.putImageData(imgData, 0, 0);
	}, [volume, side, seedMm, windowWidth, windowLevel]);

	useEffect(() => {
		if (!isRotating) return;
		const handleMove = (e: PointerEvent) => {
			const stage = stageRef.current;
			if (!stage) return;
			const rect = stage.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return;
			const nx = (e.clientX - rect.left) / rect.width;
			const ny = (e.clientY - rect.top) / rect.height;
			onChangeYawDeg(computeYawFromAxialGuidePointer(nx, ny, volume.isFlippedY === true));
		};
		const handleUp = () => setIsRotating(false);
		window.addEventListener("pointermove", handleMove);
		window.addEventListener("pointerup", handleUp);
		window.addEventListener("pointercancel", handleUp);
		return () => {
			window.removeEventListener("pointermove", handleMove);
			window.removeEventListener("pointerup", handleUp);
			window.removeEventListener("pointercancel", handleUp);
		};
	}, [isRotating, onChangeYawDeg, volume.isFlippedY]);

	const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (isRotating) return;
		const stage = stageRef.current;
		if (!stage) return;
		const rect = stage.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
		const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
		const ySign = volume.isFlippedY === true ? -1 : 1;
		const minX = volume.originMm.x;
		const maxX = volume.originMm.x + Math.max(0, volume.dimensions.width - 1) * volume.spacingMm.x;
		const minY = volume.originMm.y;
		const maxY = volume.originMm.y + Math.max(0, volume.dimensions.height - 1) * volume.spacingMm.y;
		const nextX = clamp(seedMm.x + (nx - 0.5) * AXIAL_GUIDE_FOV_MM, minX, maxX);
		const nextY = clamp(seedMm.y + (ny - 0.5) * AXIAL_GUIDE_FOV_MM * ySign, minY, maxY);
		onFocusSide();
		onPickPoint({
			x: Number(nextX.toFixed(1)),
			y: Number(nextY.toFixed(1)),
			z: seedMm.z,
		});
	};

	const title = side === "right" ? "ВНЧС справа · аксиально" : "ВНЧС слева · аксиально";
	const sideBadge = side === "right" ? "Правый" : "Левый";
	const topOrient = volume.isFlippedY === true ? "P" : "A";
	const bottomOrient = volume.isFlippedY === true ? "A" : "P";
	const scaleWidthPct = (SCALE_BAR_MM / AXIAL_GUIDE_FOV_MM) * 100;
	const zSpan = Math.max(0.1, maxZMm - minZMm);
	const zPct = clamp(((seedMm.z - minZMm) / zSpan) * 100, 0, 100);

	return (
		<div
			className="relative flex items-stretch gap-1.5 rounded-lg border border-[var(--line)] bg-black overflow-hidden min-h-[200px] sm:min-h-[228px]"
			data-testid={`cbct-tmj-axial-${side}`}
		>
			<div
				ref={stageRef}
				onClick={handleStageClick}
				className="relative flex-1 min-w-0 cursor-crosshair select-none overflow-hidden"
			>
				<canvas
					ref={canvasRef}
					className="w-full h-full object-contain block"
					aria-label={title}
				/>

				{/* 9 oblique cutting lines (1..9, lateral..medial) perpendicular to condyle long axis */}
				<svg
					viewBox="0 0 100 100"
					preserveAspectRatio="xMidYMid meet"
					className="absolute inset-0 w-full h-full pointer-events-none"
					aria-hidden="true"
				>
					{cutLines.lines.map((ln) => {
						const isActive = ln.sliceIndex === activeSliceIndex;
						return (
							<g key={ln.sliceNumber} data-testid={`cbct-tmj-cutline-${side}-${ln.sliceNumber}`}>
								<line
									x1={ln.x1Norm * 100}
									y1={ln.y1Norm * 100}
									x2={ln.x2Norm * 100}
									y2={ln.y2Norm * 100}
									stroke={isActive ? "var(--palette-teal-300)" : "#facc15"}
									strokeWidth={ln.isCenter || isActive ? 0.9 : 0.55}
									strokeDasharray={ln.isCenter ? undefined : "2.2 1.8"}
									strokeOpacity={ln.isCenter || isActive ? 0.95 : 0.8}
									className="pointer-events-auto cursor-pointer"
									onClick={(e) => {
										e.stopPropagation();
										onFocusSide();
										onSelectSliceIndex(ln.sliceIndex);
									}}
								/>
								{(ln.sliceNumber === 1 || ln.sliceNumber === 5 || ln.sliceNumber === 9) && (
									<text
										x={ln.x2Norm * 100}
										y={Math.min(97, ln.y2Norm * 100 + 3.8)}
										textAnchor="middle"
										fontSize="3.4"
										fontWeight="600"
										fill={isActive ? "#5eead4" : "#fde047"}
									>
										{ln.sliceNumber}
									</text>
								)}
							</g>
						);
					})}

					<text
						x={cutLines.lateralLabelXNorm * 100}
						y={cutLines.lateralLabelYNorm * 100}
						textAnchor="middle"
						fontSize="3.6"
						fontWeight="600"
						fill="#fde047"
					>
						лат.
					</text>
					<text
						x={cutLines.medialLabelXNorm * 100}
						y={cutLines.medialLabelYNorm * 100}
						textAnchor="middle"
						fontSize="3.6"
						fontWeight="600"
						fill="#fde047"
					>
						мед.
					</text>

					{/* Center crosshair dot */}
					<circle cx="50" cy="50" r="1.2" fill="var(--palette-teal-300)" />

					{/* Draggable rotation handle ring */}
					<circle
						data-testid={`cbct-tmj-rotate-handle-${side}`}
						cx={cutLines.handleXNorm * 100}
						cy={cutLines.handleYNorm * 100}
						r="2.8"
						fill="rgba(0,0,0,0.65)"
						stroke="#facc15"
						strokeWidth="0.9"
						className="pointer-events-auto cursor-grab active:cursor-grabbing"
						onPointerDown={(e) => {
							e.stopPropagation();
							onFocusSide();
							setIsRotating(true);
						}}
						onClick={(e) => e.stopPropagation()}
					/>
				</svg>

				{/* Top-left title & side label */}
				<div className="pointer-events-none absolute top-2 left-2 flex flex-wrap items-center gap-1.5">
					<span className="rounded-md bg-black/75 border border-white/15 px-2 py-0.5 text-[11px] font-medium text-slate-100">
						{title}
					</span>
					<span className="rounded-md bg-black/75 border border-white/15 px-1.5 py-0.5 text-[10px] text-slate-100 font-medium">
						{`${sideBadge}${isMirrored ? " · зерк." : ""}`}
					</span>
				</div>

				{/* Orientation markers */}
				<span className="pointer-events-none absolute top-2 right-2 text-[10px] font-semibold text-slate-300/90">
					{topOrient}
				</span>
				<span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-semibold text-slate-300/90">
					{bottomOrient}
				</span>
				<span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-1.5 text-[10px] font-semibold text-slate-300/90">
					П
				</span>
				<span className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-1.5 text-[10px] font-semibold text-slate-300/90">
					Л
				</span>

				{/* O/У readout & 10 mm scale */}
				<span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 font-mono tabular-nums text-[10px] text-slate-200">
					{`О ${Math.round(windowWidth)} / У ${Math.round(windowLevel)} · ${axisYawDeg.toFixed(0)}°`}
				</span>
				<div className="pointer-events-none absolute bottom-2 right-2 flex flex-col items-end gap-0.5">
					<span className="font-mono tabular-nums text-[10px] text-slate-200 drop-shadow">
						{`${SCALE_BAR_MM} мм`}
					</span>
					<div
						className="h-0.5 bg-slate-100/90 border-x border-slate-100/90"
						style={{ width: `${Math.max(24, Math.min(84, scaleWidthPct * 1.9)).toFixed(0)}px` }}
					/>
				</div>
			</div>

			{/* Vertical height rail (Z mm) */}
			<div className="w-9 max-md:w-12 shrink-0 border-l border-white/15 bg-black/90 flex flex-col items-center justify-between py-1.5 gap-1">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					aria-label={`${sideBadge}: выше на 0,5 мм`}
					title="Выше на 0,5 мм"
					leftIcon={<ChevronUp className="w-3.5 h-3.5" />}
					onClick={() => {
						onFocusSide();
						onPickPoint({
							...seedMm,
							z: Number(clamp(seedMm.z + 0.5, minZMm, maxZMm).toFixed(1)),
						});
					}}
					className="h-6 min-h-[24px] w-6 min-w-[24px] p-0 text-slate-200 hover:bg-white/10 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px]"
				/>

				<div className="relative flex-1 w-1 rounded-full bg-white/20 my-1 min-h-[60px]">
					<div
						className="absolute left-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--palette-teal-300)] border border-white/70"
						style={{ bottom: `calc(${zPct.toFixed(1)}% - 5px)` }}
					/>
				</div>

				<span className="font-mono tabular-nums text-[9px] text-slate-300 leading-none">
					{`${seedMm.z.toFixed(0)}`}
				</span>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					aria-label={`${sideBadge}: ниже на 0,5 мм`}
					title="Ниже на 0,5 мм"
					leftIcon={<ChevronDown className="w-3.5 h-3.5" />}
					onClick={() => {
						onFocusSide();
						onPickPoint({
							...seedMm,
							z: Number(clamp(seedMm.z - 0.5, minZMm, maxZMm).toFixed(1)),
						});
					}}
					className="h-6 min-h-[24px] w-6 min-w-[24px] p-0 text-slate-200 hover:bg-white/10 max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px]"
				/>
			</div>
		</div>
	);
};
