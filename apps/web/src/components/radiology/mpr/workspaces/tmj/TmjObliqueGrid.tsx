/**
 * TmjObliqueGrid.tsx — Нижняя панель срезов ВНЧС:
 * 1) Режим `slices9` (Oraxis 0.4.9): 9+9 косых срезов (правый 1·лат..9·мед слева, левый 1·лат..9·мед справа),
 *    толщина по умолчанию 0,00 мм, A/P зеркально для П/Л, шкала 10 мм.
 * 2) Режим `three_views` (Oraxis 0.4.12 #4): 2×3 сетка «Сбоку (сагиттальный) | Спереди (корональный) | Сзади (дорзальный)»
 *    одновременно для правого и левого мыщелков с инвертированным X-кликом на дорзальном виде.
 */

import React, { useEffect, useMemo, useRef } from "react";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import type { TmjCondyleAnalysisResult } from "../../cbctTmjCondyleMath";
import {
	TMJ_OBLIQUE_DEFAULTS,
	buildObliqueSliceFrame,
	extractObliqueCondyleSlice,
	mapObliquePointerToWorldMm,
	projectWorldMmToObliqueUv,
	type TmjObliqueSide,
	type TmjObliqueSliceMode,
	type TmjObliqueViewMode,
} from "../../cbctTmjObliqueMath";

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function fmtGapCompact(value: number | null | undefined): string {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value.toFixed(1).replace(".", ",")} мм`;
}

interface ObliqueTileCanvasProps {
	readonly volume: CbctVoxelVolume;
	readonly side: TmjObliqueSide;
	readonly mode: TmjObliqueViewMode;
	readonly seedMm: Point3D;
	readonly axisYawDeg: number;
	readonly sliceIndex: number;
	readonly sliceStepMm: number;
	readonly sliceThicknessMm: number;
	readonly fovMm: number;
	readonly outputSizePx: number;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly titleLabel: string;
	readonly cornerBadge?: string | undefined;
	readonly cornerWarning?: boolean | undefined;
	readonly isActive?: boolean | undefined;
	readonly testId: string;
	readonly compact?: boolean | undefined;
	readonly onPickPoint: (next: Point3D) => void;
	readonly onSelectTile?: (() => void) | undefined;
}

const ObliqueTileCanvas: React.FC<ObliqueTileCanvasProps> = ({
	volume,
	side,
	mode,
	seedMm,
	axisYawDeg,
	sliceIndex,
	sliceStepMm,
	sliceThicknessMm,
	fovMm,
	outputSizePx,
	windowWidth,
	windowLevel,
	titleLabel,
	cornerBadge,
	cornerWarning = false,
	isActive = false,
	testId,
	compact = false,
	onPickPoint,
	onSelectTile,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	const frame = useMemo(
		() =>
			buildObliqueSliceFrame({
				side,
				centerMm: seedMm,
				axisYawDeg,
				mode,
				sliceIndex,
				sliceCount: TMJ_OBLIQUE_DEFAULTS.sliceCount,
				sliceStepMm,
				fovWidthMm: fovMm,
				fovHeightMm: fovMm,
				posteriorDepthMm: TMJ_OBLIQUE_DEFAULTS.posteriorDepthMm,
				isFlippedY: volume.isFlippedY,
			}),
		[side, seedMm, axisYawDeg, mode, sliceIndex, sliceStepMm, fovMm, volume.isFlippedY],
	);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !volume.data || volume.isDisposed) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const res = extractObliqueCondyleSlice(volume, {
			side,
			centerMm: seedMm,
			axisYawDeg,
			mode,
			sliceIndex,
			sliceCount: TMJ_OBLIQUE_DEFAULTS.sliceCount,
			sliceStepMm,
			sliceThicknessMm,
			fovWidthMm: fovMm,
			fovHeightMm: fovMm,
			posteriorDepthMm: TMJ_OBLIQUE_DEFAULTS.posteriorDepthMm,
			outputSizePx,
			windowWidth,
			windowLevel,
		});
		if (res.aborted) return;

		if (canvas.width !== res.widthPx || canvas.height !== res.heightPx) {
			canvas.width = res.widthPx;
			canvas.height = res.heightPx;
		}
		const imgData = ctx.createImageData(res.widthPx, res.heightPx);
		imgData.data.set(res.data);
		ctx.putImageData(imgData, 0, 0);

		const uv = projectWorldMmToObliqueUv(seedMm, res.frame);
		const cx = uv.nx * res.widthPx;
		const cy = uv.ny * res.heightPx;
		ctx.strokeStyle = "rgba(13, 148, 136, 0.72)";
		ctx.lineWidth = Math.max(1, res.widthPx / 160);
		ctx.beginPath();
		ctx.moveTo(cx, 0);
		ctx.lineTo(cx, res.heightPx);
		ctx.moveTo(0, cy);
		ctx.lineTo(res.widthPx, cy);
		ctx.stroke();

		ctx.beginPath();
		ctx.arc(cx, cy, Math.max(2.5, res.widthPx / 48), 0, Math.PI * 2);
		ctx.stroke();
	}, [
		volume,
		side,
		seedMm,
		axisYawDeg,
		mode,
		sliceIndex,
		sliceStepMm,
		sliceThicknessMm,
		fovMm,
		outputSizePx,
		windowWidth,
		windowLevel,
	]);

	const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
		onSelectTile?.();
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
		const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
		onPickPoint(mapObliquePointerToWorldMm(nx, ny, frame, volume));
	};

	const scaleWidthPx = Math.max(18, Math.min(46, Math.round((10 / fovMm) * (compact ? 62 : 110))));

	return (
		<div
			className={[
				"relative bg-black rounded-lg border overflow-hidden flex items-center justify-center min-w-0",
				compact ? "aspect-square min-h-[86px]" : "min-h-[168px] aspect-[4/3]",
				isActive ? "border-[var(--palette-teal-300)]" : "border-[var(--line)]",
			].join(" ")}
			data-testid={testId}
			data-slice-mode={mode}
			data-mirrored-x={frame.isMirroredX ? "true" : "false"}
		>
			<canvas
				ref={canvasRef}
				onClick={handleClick}
				className="w-full h-full object-contain cursor-crosshair block"
				aria-label={titleLabel}
			/>

			{/* Title badge */}
			<span className="pointer-events-none absolute top-1 left-1 rounded bg-black/75 border border-white/15 px-1.5 py-0.5 text-[10px] font-medium text-slate-100 leading-tight max-w-[82%] truncate">
				{titleLabel}
			</span>

			{/* Optional joint-space / warning badge on 3-view cards */}
			{cornerBadge ? (
				<span
					className={[
						"pointer-events-none absolute top-1 right-1 rounded px-1.5 py-0.5 font-mono tabular-nums text-[10px] leading-tight border",
						cornerWarning
							? "bg-[var(--warn-bg)] border-[var(--warn-fg)]/40 text-[var(--warn-fg)]"
							: "bg-black/75 border-white/15 text-slate-100",
					].join(" ")}
				>
					{cornerBadge}
				</span>
			) : null}

			{/* Orientation labels: S/I + mirrored A/P for R/L (or Л/П on posterior!) */}
			<span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 text-[9px] font-semibold text-slate-300/85">
				{frame.topLabelRu}
			</span>
			<span className="pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[9px] font-semibold text-slate-300/85">
				{frame.bottomLabelRu}
			</span>
			<span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-1 text-[10px] font-semibold text-slate-100/90 drop-shadow">
				{frame.leftLabelRu}
			</span>
			<span className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-1 text-[10px] font-semibold text-slate-100/90 drop-shadow">
				{frame.rightLabelRu}
			</span>

			{/* 10 mm calibration bar */}
			<div className="pointer-events-none absolute bottom-1 right-1.5 flex flex-col items-end gap-0.5">
				{!compact ? (
					<span className="font-mono tabular-nums text-[9px] text-slate-200/90 leading-none">
						10 мм
					</span>
				) : null}
				<div
					className="h-0.5 bg-slate-100/85"
					style={{ width: `${scaleWidthPx}px` }}
				/>
			</div>
		</div>
	);
};

export interface TmjObliqueGridProps {
	readonly volume: CbctVoxelVolume;
	readonly bottomViewMode: "slices9" | "three_views";
	readonly sliceMode: TmjObliqueSliceMode;
	readonly sliceStepMm: number;
	readonly sliceThicknessMm: number;
	readonly rightSeedMm: Point3D;
	readonly leftSeedMm: Point3D;
	readonly rightYawDeg: number;
	readonly leftYawDeg: number;
	readonly rightActiveSliceIndex: number;
	readonly leftActiveSliceIndex: number;
	readonly rightResult: TmjCondyleAnalysisResult;
	readonly leftResult: TmjCondyleAnalysisResult;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly onPickRightPoint: (next: Point3D) => void;
	readonly onPickLeftPoint: (next: Point3D) => void;
	readonly onSelectRightSliceIndex: (index: number) => void;
	readonly onSelectLeftSliceIndex: (index: number) => void;
}

const SLICE_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

function jointSpaceCornerInfo(
	result: TmjCondyleAnalysisResult,
	view: TmjObliqueViewMode,
): { readonly label?: string | undefined; readonly warning: boolean } {
	if (!result.ok) {
		return { label: "Нет ямки", warning: true };
	}
	if (view === "sagittal") {
		const hasWarn = Boolean(result.quality?.possibleAnkylosis);
		return {
			label: hasWarn ? "Сращение?" : `В: ${fmtGapCompact(result.sjsMm)}`,
			warning: hasWarn || result.sjsMm === null,
		};
	}
	if (view === "coronal") {
		return {
			label: `П: ${fmtGapCompact(result.ajsMm)}`,
			warning: result.ajsMm === null,
		};
	}
	const hasWarn = Boolean(result.quality?.hasThinCortex || result.quality?.hasSubchondralDefect);
	return {
		label: hasWarn ? "Проверить" : `З: ${fmtGapCompact(result.pjsMm)}`,
		warning: hasWarn || result.pjsMm === null,
	};
}

export const TmjObliqueGrid: React.FC<TmjObliqueGridProps> = ({
	volume,
	bottomViewMode,
	sliceMode,
	sliceStepMm,
	sliceThicknessMm,
	rightSeedMm,
	leftSeedMm,
	rightYawDeg,
	leftYawDeg,
	rightActiveSliceIndex,
	leftActiveSliceIndex,
	rightResult,
	leftResult,
	windowWidth,
	windowLevel,
	onPickRightPoint,
	onPickLeftPoint,
	onSelectRightSliceIndex,
	onSelectLeftSliceIndex,
}) => {
	if (bottomViewMode === "three_views") {
		const rows: readonly {
			readonly side: TmjObliqueSide;
			readonly sideLabel: string;
			readonly seedMm: Point3D;
			readonly yawDeg: number;
			readonly result: TmjCondyleAnalysisResult;
			readonly onPick: (next: Point3D) => void;
		}[] = [
			{
				side: "right",
				sideLabel: "Правый ВНЧС",
				seedMm: rightSeedMm,
				yawDeg: rightYawDeg,
				result: rightResult,
				onPick: onPickRightPoint,
			},
			{
				side: "left",
				sideLabel: "Левый ВНЧС",
				seedMm: leftSeedMm,
				yawDeg: leftYawDeg,
				result: leftResult,
				onPick: onPickLeftPoint,
			},
		];

		return (
			<div
				className="flex flex-col gap-2 min-w-0"
				data-testid="cbct-tmj-three-views-grid"
			>
				{rows.map((row) => {
					const sagInfo = jointSpaceCornerInfo(row.result, "sagittal");
					const corInfo = jointSpaceCornerInfo(row.result, "coronal");
					const postInfo = jointSpaceCornerInfo(row.result, "posterior");
					return (
						<div
							key={row.side}
							className="grid grid-cols-1 md:grid-cols-3 gap-2 min-w-0"
							data-testid={`cbct-tmj-row-${row.side}`}
						>
							<ObliqueTileCanvas
								volume={volume}
								side={row.side}
								mode="sagittal"
								seedMm={row.seedMm}
								axisYawDeg={row.yawDeg}
								sliceIndex={4}
								sliceStepMm={sliceStepMm}
								sliceThicknessMm={sliceThicknessMm}
								fovMm={TMJ_OBLIQUE_DEFAULTS.fovWidthMm}
								outputSizePx={TMJ_OBLIQUE_DEFAULTS.threeViewSizePx}
								windowWidth={windowWidth}
								windowLevel={windowLevel}
								titleLabel={`${row.sideLabel} · Сбоку`}
								cornerBadge={sagInfo.label}
								cornerWarning={sagInfo.warning}
								testId={`cbct-tmj-viewport-${row.side}-sagittal`}
								onPickPoint={row.onPick}
							/>
							<ObliqueTileCanvas
								volume={volume}
								side={row.side}
								mode="coronal"
								seedMm={row.seedMm}
								axisYawDeg={row.yawDeg}
								sliceIndex={4}
								sliceStepMm={sliceStepMm}
								sliceThicknessMm={sliceThicknessMm}
								fovMm={TMJ_OBLIQUE_DEFAULTS.fovWidthMm}
								outputSizePx={TMJ_OBLIQUE_DEFAULTS.threeViewSizePx}
								windowWidth={windowWidth}
								windowLevel={windowLevel}
								titleLabel={`${row.sideLabel} · Спереди`}
								cornerBadge={corInfo.label}
								cornerWarning={corInfo.warning}
								testId={`cbct-tmj-viewport-${row.side}-coronal`}
								onPickPoint={row.onPick}
							/>
							<ObliqueTileCanvas
								volume={volume}
								side={row.side}
								mode="posterior"
								seedMm={row.seedMm}
								axisYawDeg={row.yawDeg}
								sliceIndex={4}
								sliceStepMm={sliceStepMm}
								sliceThicknessMm={sliceThicknessMm}
								fovMm={TMJ_OBLIQUE_DEFAULTS.fovWidthMm}
								outputSizePx={TMJ_OBLIQUE_DEFAULTS.threeViewSizePx}
								windowWidth={windowWidth}
								windowLevel={windowLevel}
								titleLabel={`${row.sideLabel} · Сзади`}
								cornerBadge={postInfo.label}
								cornerWarning={postInfo.warning}
								testId={`cbct-tmj-viewport-${row.side}-posterior`}
								onPickPoint={row.onPick}
							/>
						</div>
					);
				})}
			</div>
		);
	}

	// Default Oraxis 0.4.9 layout: 9+9 oblique slices (Right 1..9 left, Left 1..9 right)
	const modeLabel = sliceMode === "sagittal" ? "сагитт." : "корон.";
	return (
		<div
			className="grid grid-cols-1 xl:grid-cols-2 gap-2.5 min-w-0"
			data-testid="cbct-tmj-slices9-grid"
		>
			{(
				[
					{
						side: "right" as const,
						heading: `Правый · 1–9 (${modeLabel})`,
						seedMm: rightSeedMm,
						yawDeg: rightYawDeg,
						activeIdx: rightActiveSliceIndex,
						onPick: onPickRightPoint,
						onSelectIdx: onSelectRightSliceIndex,
					},
					{
						side: "left" as const,
						heading: `Левый · 1–9 (${modeLabel})`,
						seedMm: leftSeedMm,
						yawDeg: leftYawDeg,
						activeIdx: leftActiveSliceIndex,
						onPick: onPickLeftPoint,
						onSelectIdx: onSelectLeftSliceIndex,
					},
				] as const
			).map((group) => (
				<section
					key={group.side}
					className="flex flex-col gap-1.5 min-w-0"
					data-testid={`cbct-tmj-slices9-${group.side}`}
				>
					<div className="flex items-center justify-between gap-2 px-0.5">
						<span className="text-[11px] font-medium text-[var(--ink-2)]">{group.heading}</span>
						<span className="font-mono tabular-nums text-[10px] text-[var(--ink-muted)]">
							{`шаг ${sliceStepMm.toFixed(2).replace(".", ",")} · толщ. ${sliceThicknessMm.toFixed(2).replace(".", ",")} мм`}
						</span>
					</div>
					<div className="grid grid-cols-3 gap-1.5 min-w-0">
						{SLICE_INDICES.map((idx) => {
							const tileNum = idx + 1;
							const tileLabel =
								idx === 0
									? "1 · лат."
									: idx === 8
										? "9 · мед."
										: `${tileNum}`;
							return (
								<ObliqueTileCanvas
									key={tileNum}
									volume={volume}
									side={group.side}
									mode={sliceMode}
									seedMm={group.seedMm}
									axisYawDeg={group.yawDeg}
									sliceIndex={idx}
									sliceStepMm={sliceStepMm}
									sliceThicknessMm={sliceThicknessMm}
									fovMm={TMJ_OBLIQUE_DEFAULTS.fovWidthMm}
									outputSizePx={TMJ_OBLIQUE_DEFAULTS.tileSizePx}
									windowWidth={windowWidth}
									windowLevel={windowLevel}
									titleLabel={tileLabel}
									isActive={idx === group.activeIdx}
									compact
									testId={`cbct-tmj-tile-${group.side}-${tileNum}`}
									onSelectTile={() => group.onSelectIdx(idx)}
									onPickPoint={group.onPick}
								/>
							);
						})}
					</div>
				</section>
			))}
		</div>
	);
};
