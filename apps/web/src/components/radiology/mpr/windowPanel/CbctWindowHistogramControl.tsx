/**
 * CbctWindowHistogramControl.tsx — Интерактивная гистограмма плотности тканей КЛКТ.
 *
 * Показывает реальное распределение вокселей (128–256 бинов, без копии волюма),
 * динамические метки `воздух · мягкие · кость · эмаль` и перетаскиваемый диапазон окна
 * `[Уровень − Ширина/2, Уровень + Ширина/2]` (мышь, тач >= 44px на мобильных, клавиши ←/→).
 */

import React, { useMemo, useRef, useState } from "react";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { AdaptiveTissueLevelsResult } from "../cbctHistogramLevels";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	applyHistogramDragDelta,
	applyHistogramKeyboardStep,
	buildWindowHistogramData,
	computeWindowBandPct,
	type HistogramDragMode,
} from "./cbctWindowHistogramMath";

export interface CbctWindowHistogramControlProps {
	readonly volume?: Pick<CbctVoxelVolume, "data" | "isDisposed"> | null | undefined;
	readonly levels?: AdaptiveTissueLevelsResult | null | undefined;
	readonly bins?: readonly number[] | null | undefined;
	readonly rangeMin?: number | undefined;
	readonly rangeMax?: number | undefined;
	readonly binCount?: number | undefined;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly onChangeWindow?: ((nextWidth: number, nextLevel: number) => void) | undefined;
	readonly onChangeWindowWidth?: ((nextWidth: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((nextLevel: number) => void) | undefined;
	readonly disabled?: boolean | undefined;
	readonly testId?: string | undefined;
}

interface ActiveDragState {
	readonly pointerId: number;
	readonly mode: HistogramDragMode;
	readonly startClientX: number;
	readonly trackWidthPx: number;
	readonly startWidth: number;
	readonly startLevel: number;
}

const SVG_WIDTH = 256;
const SVG_HEIGHT = 68;
const PLOT_BOTTOM = 64;
const PLOT_HEIGHT = 56;

export const CbctWindowHistogramControl: React.FC<CbctWindowHistogramControlProps> = ({
	volume,
	levels,
	bins,
	rangeMin,
	rangeMax,
	binCount,
	windowWidth,
	windowLevel,
	onChangeWindow,
	onChangeWindowWidth,
	onChangeWindowLevel,
	disabled = false,
	testId = "cbct-window-histogram",
}) => {
	const trackRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<ActiveDragState | null>(null);
	const [activeMode, setActiveMode] = useState<HistogramDragMode | null>(null);

	const histogramResult = useMemo(
		() => buildWindowHistogramData({ volume, levels, bins, rangeMin, rangeMax, binCount }),
		[volume, levels, bins, rangeMin, rangeMax, binCount],
	);

	const canEdit = Boolean(
		!disabled && (onChangeWindow || (onChangeWindowWidth && onChangeWindowLevel) || onChangeWindowWidth || onChangeWindowLevel),
	);

	const emitWindow = (nextWidth: number, nextLevel: number) => {
		if (onChangeWindow) {
			onChangeWindow(nextWidth, nextLevel);
			return;
		}
		if (nextWidth !== windowWidth) onChangeWindowWidth?.(nextWidth);
		if (nextLevel !== windowLevel) onChangeWindowLevel?.(nextLevel);
	};

	if (!histogramResult.ok) {
		const emptyText =
			histogramResult.reason === "flat_volume"
				? "Все точки снимка имеют одинаковую плотность"
				: "Гистограмма появится после загрузки объёма";
		return (
			<div
				data-testid={`${testId}-empty`}
				className="flex flex-col justify-center items-center min-h-[76px] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 text-center"
			>
				<span className="text-xs text-[var(--ink-muted)] leading-snug">{emptyText}</span>
			</div>
		);
	}

	const hist = histogramResult.data;
	const band = computeWindowBandPct(windowWidth, windowLevel, hist.rangeMin, hist.rangeMax);
	const barCount = hist.normalizedHeights.length;
	const barStep = SVG_WIDTH / Math.max(1, barCount);
	const barWidth = Math.max(1, barStep - 0.15);

	const startPointerDrag = (mode: HistogramDragMode) => (e: React.PointerEvent<HTMLDivElement>) => {
		if (!canEdit) return;
		const trackEl = trackRef.current;
		const rect = trackEl?.getBoundingClientRect();
		const trackWidthPx = rect && rect.width > 0 ? rect.width : 256;
		e.stopPropagation();
		e.preventDefault();
		const captureTarget = trackEl ?? e.currentTarget;
		if (typeof captureTarget.setPointerCapture === "function") {
			try {
				captureTarget.setPointerCapture(e.pointerId);
			} catch (err: unknown) {
				clientLogger.debug("[CbctWindowHistogramControl] setPointerCapture skipped", err, {
					module: "CbctWindowHistogramControl",
				});
			}
		}
		dragRef.current = {
			pointerId: e.pointerId,
			mode,
			startClientX: e.clientX,
			trackWidthPx,
			startWidth: windowWidth,
			startLevel: windowLevel,
		};
		setActiveMode(mode);
	};

	const movePointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		const deltaRatio = (e.clientX - drag.startClientX) / Math.max(1, drag.trackWidthPx);
		const next = applyHistogramDragDelta({
			mode: drag.mode,
			startWidth: drag.startWidth,
			startLevel: drag.startLevel,
			deltaRatio,
			rangeMin: hist.rangeMin,
			rangeMax: hist.rangeMax,
		});
		emitWindow(next.windowWidth, next.windowLevel);
	};

	const endPointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		const captureTarget = trackRef.current ?? e.currentTarget;
		if (typeof captureTarget.releasePointerCapture === "function") {
			try {
				captureTarget.releasePointerCapture(e.pointerId);
			} catch (err: unknown) {
				clientLogger.debug("[CbctWindowHistogramControl] releasePointerCapture skipped", err, {
					module: "CbctWindowHistogramControl",
				});
			}
		}
		dragRef.current = null;
		setActiveMode(null);
	};

	const handleKeyDown = (mode: HistogramDragMode) => (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (!canEdit) return;
		const direction = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : null;
		if (direction === null) return;
		e.preventDefault();
		const next = applyHistogramKeyboardStep({
			mode,
			windowWidth,
			windowLevel,
			direction,
			shiftKey: e.shiftKey,
			rangeMin: hist.rangeMin,
			rangeMax: hist.rangeMax,
		});
		emitWindow(next.windowWidth, next.windowLevel);
	};

	return (
		<div
			data-testid={testId}
			className="flex flex-col gap-1.5 select-none"
		>
			<div
				ref={trackRef}
				className="relative h-[74px] max-md:h-[84px] w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden touch-none"
				onPointerMove={movePointerDrag}
				onPointerUp={endPointerDrag}
				onPointerCancel={endPointerDrag}
			>
				<svg
					viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
					preserveAspectRatio="none"
					aria-hidden="true"
					className="w-full h-full block pointer-events-none"
				>
					{/* Adaptive tissue anchor guides */}
					{hist.tissueLabels.map((lbl) => {
						const x = (lbl.rawPct / 100) * SVG_WIDTH;
						return (
							<line
								key={lbl.id}
								x1={x}
								x2={x}
								y1={4}
								y2={PLOT_BOTTOM}
								stroke="var(--line-strong)"
								strokeWidth={0.75}
								strokeDasharray="2 2"
							/>
						);
					})}

					{/* Real intensity histogram bars */}
					{hist.normalizedHeights.map((h, idx) => {
						if (h <= 0) return null;
						const barHeight = Math.max(1.5, h * PLOT_HEIGHT);
						const x = idx * barStep;
						const centerPct = ((idx + 0.5) / Math.max(1, barCount)) * 100;
						const isInWindow = centerPct >= band.leftPct && centerPct <= band.rightPct;
						return (
							<rect
								key={idx}
								x={x}
								y={PLOT_BOTTOM - barHeight}
								width={barWidth}
								height={barHeight}
								fill={isInWindow ? "var(--palette-teal-300)" : "var(--ink-muted)"}
								fillOpacity={isInWindow ? 0.8 : 0.3}
							/>
						);
					})}

					{/* Subtle ramp diagonal representing linear window transfer */}
					<line
						x1={(band.leftPct / 100) * SVG_WIDTH}
						y1={PLOT_BOTTOM}
						x2={(band.rightPct / 100) * SVG_WIDTH}
						y2={8}
						stroke="var(--palette-teal-300)"
						strokeWidth={1.6}
						strokeOpacity={0.92}
					/>
				</svg>

				{/* Active highlighted window band (center drag moves Level) */}
				<div
					role="slider"
					tabIndex={canEdit ? 0 : -1}
					aria-label="Уровень окна на гистограмме"
					aria-valuemin={Math.round(hist.rangeMin)}
					aria-valuemax={Math.round(hist.rangeMax)}
					aria-valuenow={Math.round(windowLevel)}
					data-testid={`${testId}-band`}
					onPointerDown={startPointerDrag("level")}
					onKeyDown={handleKeyDown("level")}
					style={{
						left: `${band.leftPct}%`,
						width: `${Math.max(2, band.widthPct)}%`,
					}}
					className={`absolute top-0 bottom-0 border-x-2 border-[var(--palette-teal-300)] bg-[rgba(94,234,212,0.12)] focus-visible:outline-2 focus-visible:outline-[var(--palette-teal-300)] focus-visible:outline-offset-[-2px] ${
						canEdit ? (activeMode === "level" ? "cursor-grabbing" : "cursor-grab") : "pointer-events-none"
					}`}
				/>

				{/* Left edge handle (adjusts Window Width from low side) */}
				{canEdit && (
					<div
						role="slider"
						tabIndex={0}
						aria-label="Нижняя граница окна"
						aria-valuemin={Math.round(hist.rangeMin)}
						aria-valuemax={Math.round(hist.rangeMax)}
						aria-valuenow={Math.round(band.lowHu)}
						data-testid={`${testId}-handle-low`}
						onPointerDown={startPointerDrag("low")}
						onKeyDown={handleKeyDown("low")}
						style={{ left: `${band.leftPct}%` }}
						className="absolute top-0 bottom-0 -translate-x-1/2 w-4 max-md:w-11 max-md:min-w-[44px] flex items-center justify-center cursor-ew-resize z-10 focus-visible:outline-2 focus-visible:outline-[var(--palette-teal-300)]"
					>
						<span className="w-1 h-6 max-md:h-8 rounded-full bg-[var(--palette-teal-300)] shadow-sm" />
					</div>
				)}

				{/* Right edge handle (adjusts Window Width from high side) */}
				{canEdit && (
					<div
						role="slider"
						tabIndex={0}
						aria-label="Верхняя граница окна"
						aria-valuemin={Math.round(hist.rangeMin)}
						aria-valuemax={Math.round(hist.rangeMax)}
						aria-valuenow={Math.round(band.highHu)}
						data-testid={`${testId}-handle-high`}
						onPointerDown={startPointerDrag("high")}
						onKeyDown={handleKeyDown("high")}
						style={{ left: `${band.rightPct}%` }}
						className="absolute top-0 bottom-0 -translate-x-1/2 w-4 max-md:w-11 max-md:min-w-[44px] flex items-center justify-center cursor-ew-resize z-10 focus-visible:outline-2 focus-visible:outline-[var(--palette-teal-300)]"
					>
						<span className="w-1 h-6 max-md:h-8 rounded-full bg-[var(--palette-teal-300)] shadow-sm" />
					</div>
				)}
			</div>

			{/* Anatomical axis labels placed dynamically from adaptive tissue levels */}
			{hist.tissueLabels.length > 0 && (
				<div
					data-testid={`${testId}-labels`}
					className="relative h-4 w-full text-[11px] leading-4 text-[var(--ink-muted)]"
				>
					{hist.tissueLabels.map((lbl) => (
						<span
							key={lbl.id}
							data-testid={`${testId}-label-${lbl.id}`}
							style={{ left: `${lbl.labelPct}%` }}
							className="absolute top-0 -translate-x-1/2 whitespace-nowrap"
						>
							{lbl.label}
						</span>
					))}
				</div>
			)}
		</div>
	);
};
