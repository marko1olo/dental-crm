/**
 * CbctCompareViewportPanel.tsx — Вьюпорты сравнения двух КТ (4 режима), канвас-рендер и ползунки.
 */

import React, { useEffect, useRef } from "react";
import { FolderOpen } from "lucide-react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { SignedDistanceMapSliceResult } from "../cbctVolumeCompare";
import { DenteBadge, DenteEmptyState, DenteSlider } from "../../../ui";
import {
	renderCompareSliceRgba,
	type CompareRegistrationOutput,
	type CompareRegistrationState,
	type CompareViewMode,
	type ExtractedCompareSlice,
} from "./cbctCompareEngine";
import { drawRgbaToCanvas } from "./cbctCompareWorkspaceHelpers";

export interface CompareSliceBundle {
	readonly fixedSlice: ExtractedCompareSlice;
	readonly alignedMoving: Float32Array | null;
}

export interface CbctCompareViewportPanelProps {
	readonly beforeVolume: CbctVoxelVolume | null;
	readonly afterVolume: CbctVoxelVolume | null;
	readonly afterLabel: string | null;
	readonly viewMode: CompareViewMode;
	readonly wipePct: number;
	readonly flickerPhase: "before" | "after";
	readonly clampedSliceIdx: number;
	readonly maxSliceIdx: number;
	readonly onChangeSliceIdx: (idx: number) => void;
	readonly onChangeWipePct: (pct: number) => void;
	readonly onViewportWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
	readonly onOpenPicker: () => void;
	readonly regState: CompareRegistrationState;
	readonly regResult: CompareRegistrationOutput | null;
	readonly rmseBadgeText: string;
	readonly sliceBundle: CompareSliceBundle | null;
	readonly sliceDiffMetrics: SignedDistanceMapSliceResult | null;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly compositeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly beforeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly afterCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}

export const CbctCompareViewportPanel: React.FC<CbctCompareViewportPanelProps> = ({
	beforeVolume,
	afterVolume,
	afterLabel,
	viewMode,
	wipePct,
	flickerPhase,
	clampedSliceIdx,
	maxSliceIdx,
	onChangeSliceIdx,
	onChangeWipePct,
	onViewportWheel,
	onOpenPicker,
	regState,
	regResult,
	rmseBadgeText,
	sliceBundle,
	sliceDiffMetrics,
	windowWidth,
	windowLevel,
	compositeCanvasRef,
	beforeCanvasRef,
	afterCanvasRef,
}) => {
	const compositeImgDataRef = useRef<ImageData | null>(null);
	const beforeImgDataRef = useRef<ImageData | null>(null);
	const afterImgDataRef = useRef<ImageData | null>(null);

	useEffect(() => {
		return () => {
			compositeImgDataRef.current = null;
			beforeImgDataRef.current = null;
			afterImgDataRef.current = null;
		};
	}, []);

	useEffect(() => {
		if (!sliceBundle?.alignedMoving) return;
		const { fixedSlice, alignedMoving } = sliceBundle;
		if (viewMode === "side_by_side") {
			const beforeRgba = renderCompareSliceRgba({
				fixedSlice,
				alignedMovingData: alignedMoving,
				mode: "before",
				windowWidth,
				windowLevel,
			});
			const afterRgba = renderCompareSliceRgba({
				fixedSlice,
				alignedMovingData: alignedMoving,
				mode: "after",
				windowWidth,
				windowLevel,
			});
			drawRgbaToCanvas(
				beforeCanvasRef.current,
				fixedSlice.width,
				fixedSlice.height,
				beforeRgba,
				beforeImgDataRef,
			);
			drawRgbaToCanvas(
				afterCanvasRef.current,
				fixedSlice.width,
				fixedSlice.height,
				afterRgba,
				afterImgDataRef,
			);
			return;
		}
		const renderMode =
			viewMode === "flicker"
				? flickerPhase
				: viewMode === "wipe"
					? "wipe"
					: "overlay";
		const rgba = renderCompareSliceRgba({
			fixedSlice,
			alignedMovingData: alignedMoving,
			mode: renderMode,
			wipePct,
			windowWidth,
			windowLevel,
		});
		drawRgbaToCanvas(
			compositeCanvasRef.current,
			fixedSlice.width,
			fixedSlice.height,
			rgba,
			compositeImgDataRef,
		);
	}, [
		afterCanvasRef,
		beforeCanvasRef,
		compositeCanvasRef,
		flickerPhase,
		sliceBundle,
		viewMode,
		windowLevel,
		windowWidth,
		wipePct,
	]);

	return (
		<section className="flex-1 min-w-0 min-h-[300px] flex flex-col p-2.5 gap-2 overflow-hidden">
			{!beforeVolume ? (
				<DenteEmptyState
					title="Сначала откройте первую КТ"
					description="Первая КТ используется как снимок «до», после чего можно загрузить вторую КТ для сравнения."
					testId="cbct-compare-no-before-empty"
					className="flex-1"
				/>
			) : !afterVolume ? (
				<DenteEmptyState
					title="Вторая КТ ещё не выбрана"
					description="Открытая сейчас КТ — первая («до»). Выберите вторую КТ этого пациента («после»), чтобы совместить снимки и увидеть сдвиг костей и зубов."
					actionLabel="Открыть вторую КТ"
					actionIcon={<FolderOpen />}
					onAction={onOpenPicker}
					testId="cbct-compare-empty-after"
					className="flex-1"
				/>
			) : (
				<>
					<div
						onWheel={onViewportWheel}
						className={`flex-1 min-h-[240px] flex gap-2 ${
							viewMode === "side_by_side" ? "flex-col sm:flex-row" : "flex-col"
						}`}
					>
						{viewMode === "side_by_side" ? (
							<>
								<div
									data-testid="cbct-compare-viewport-before"
									className="relative flex-1 min-w-0 min-h-[200px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
								>
									<canvas
										ref={beforeCanvasRef}
										className="max-w-full max-h-full w-auto h-full object-contain"
									/>
									<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-medium text-[var(--info-fg)]">
										До
									</span>
									<span
										data-testid="cbct-compare-rmse-badge-before"
										className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-sans tabular-nums font-semibold text-[var(--palette-graphite-100)]"
									>
										{rmseBadgeText}
									</span>
								</div>
								<div
									data-testid="cbct-compare-viewport-after"
									className="relative flex-1 min-w-0 min-h-[200px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
								>
									<canvas
										ref={afterCanvasRef}
										className="max-w-full max-h-full w-auto h-full object-contain"
									/>
									<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-medium text-[var(--warn-fg)]">
										{afterLabel ? `После · ${afterLabel}` : "После"}
									</span>
									<span
										data-testid="cbct-compare-rmse-badge-after"
										className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-sans tabular-nums font-semibold text-[var(--palette-graphite-100)]"
									>
										{rmseBadgeText}
									</span>
								</div>
							</>
						) : (
							<div
								data-testid="cbct-compare-viewport-composite"
								className="relative flex-1 min-w-0 min-h-[220px] rounded-xl border border-[var(--line)] bg-black overflow-hidden flex items-center justify-center"
							>
								<canvas
									ref={compositeCanvasRef}
									className="max-w-full max-h-full w-auto h-full object-contain"
								/>
								<span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-medium text-[var(--palette-graphite-100)]">
									{viewMode === "flicker"
										? flickerPhase === "before"
											? "По очереди: до"
											: "По очереди: после"
										: viewMode === "wipe"
											? `Шторка: ${wipePct}%`
											: "Наложение: до и после"}
								</span>
								<span
									data-testid="cbct-compare-rmse-badge-composite"
									className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-sans tabular-nums font-semibold text-[var(--palette-graphite-100)]"
								>
									{rmseBadgeText}
								</span>
								{viewMode === "overlay" && (
									<div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-2 px-2 py-1 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] text-[var(--palette-graphite-200)]">
										<span className="inline-flex items-center gap-1">
											<span className="w-2 h-2 rounded-full bg-[var(--info-fg)] inline-block" />
											До
										</span>
										<span className="inline-flex items-center gap-1">
											<span className="w-2 h-2 rounded-full bg-[var(--warn-fg)] inline-block" />
											После
										</span>
										<span className="inline-flex items-center gap-1">
											<span className="w-2 h-2 rounded-full bg-[#e2dfd9] inline-block" />
											Совпало (кость)
										</span>
									</div>
								)}
								{sliceDiffMetrics && Number.isFinite(sliceDiffMetrics.rmseMm) && (
									<div className="pointer-events-none absolute bottom-2 right-2 px-2 py-1 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)] border border-[var(--line)] text-[11px] font-sans tabular-nums text-[var(--palette-graphite-200)]">
										Прирост +{sliceDiffMetrics.maxGainMm.toFixed(1).replace(".", ",")} мм · Убыль{" "}
										{sliceDiffMetrics.maxResorptionMm.toFixed(1).replace(".", ",")} мм
									</div>
								)}
							</div>
						)}
					</div>

					<div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
						<DenteSlider
							label="Срез Z"
							min={0}
							max={Math.max(1, maxSliceIdx)}
							step={1}
							value={clampedSliceIdx}
							onChange={onChangeSliceIdx}
							formatValue={(val) => `${Math.round(val) + 1} / ${maxSliceIdx + 1}`}
							testId="cbct-compare-slice-slider"
						/>
						{viewMode === "wipe" ? (
							<DenteSlider
								label="Шторка (до / после)"
								min={0}
								max={100}
								step={1}
								value={wipePct}
								onChange={onChangeWipePct}
								unit="%"
								testId="cbct-compare-wipe-slider"
							/>
						) : (
							<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] px-1">
								<span>Перекрытие областей</span>
								<DenteBadge
									tone={
										regResult?.overlap?.inField
											? "success"
											: regState === "done"
												? "warning"
												: "neutral"
									}
								>
									{regState === "done" && regResult?.overlap
										? `${Math.round(regResult.overlap.overlapRatioMin * 100)}%`
										: "Не оценено"}
								</DenteBadge>
							</div>
						)}
					</div>
				</>
			)}
		</section>
	);
};
