/**
 * DENTE CRM — Viewport Ruler Toolbar
 * Standards: DICOM Part 3 / PS 3.3, Planmeca Romexis 6.x, Vatech Ez3D-i
 * Mandate 8k (Compact Clinical Density 28–32px) & Mandate 8b (<= 300 lines).
 */

import React, { useCallback, useMemo, useState, useEffect } from "react";
import { Compass, Ruler, Sparkles, Spline, Trash2 } from "lucide-react";
import type {
	CbctAngleMeasurement,
	CbctMeasurementRuler,
	CbctViewportType,
} from "../cbctMprMath";
import {
	type CbctColorMapMode,
	getSharedCbctGlContext,
} from "./webgl/CbctVolumeGlContext";
import { getNextSharpenAmount } from "../CbctColormapFlyout";
import {
	filterAnglesByViewport,
	filterRulersByViewport,
	formatRulerDistanceMm,
	getAngleSummary,
	getRulerSummary,
} from "./rulerMeasurementMath";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui";

export interface CbctViewportRulerToolbarProps {
	readonly viewportType: CbctViewportType;
	readonly activeTool?: string | undefined;
	readonly onSelectTool?: ((tool: "ruler" | "crosshair" | "angle") => void) | undefined;
	readonly rulers?: readonly CbctMeasurementRuler[] | undefined;
	readonly onClearRulers?: ((viewport?: CbctViewportType) => void) | undefined;
	readonly angles?: readonly CbctAngleMeasurement[] | undefined;
	readonly onClearAngles?: ((viewport?: CbctViewportType) => void) | undefined;
	readonly className?: string | undefined;
	readonly colorMap?: CbctColorMapMode | number | undefined;
	readonly onSelectColorMap?: ((mode: CbctColorMapMode) => void) | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly onChangeSharpenAmount?: ((amount: number) => void) | undefined;
	readonly showSharpenControl?: boolean | undefined;
	readonly showEndoCanalControl?: boolean | undefined;
	readonly onToggleEndoCanal?: (() => void) | undefined;
	readonly isEndoCanalActive?: boolean | undefined;
	readonly endoCanalCount?: number | undefined;
	readonly onClearEndoCanals?: ((viewport?: CbctViewportType) => void) | undefined;
}

/**
 * 1-Click Viewport Caliper Ruler Toolbar (Strict 28–32px height per Mandate 8k)
 */
export const CbctViewportRulerToolbar: React.FC<CbctViewportRulerToolbarProps> = ({
	viewportType,
	activeTool,
	onSelectTool,
	rulers = [],
	onClearRulers,
	angles = [],
	onClearAngles,
	className = "",
	sharpenAmount,
	onChangeSharpenAmount,
	showSharpenControl = false,
	showEndoCanalControl = false,
	onToggleEndoCanal,
	isEndoCanalActive = false,
	endoCanalCount = 0,
	onClearEndoCanals,
}) => {
	const isRulerActive = activeTool === "ruler";
	const isAngleActive = activeTool === "angle";
	const isEndoActive = activeTool === "endo_canal" || isEndoCanalActive;
	const viewportRulers = useMemo(
		() => filterRulersByViewport(rulers, viewportType),
		[rulers, viewportType],
	);
	const summary = useMemo(() => getRulerSummary(viewportRulers), [viewportRulers]);

	const viewportAngles = useMemo(
		() => filterAnglesByViewport(angles, viewportType),
		[angles, viewportType],
	);
	const angleSummary = useMemo(() => getAngleSummary(viewportAngles), [viewportAngles]);

	const [localSharpen, setLocalSharpen] = useState<number>(() => {
		if (sharpenAmount !== undefined) return sharpenAmount;
		try {
			return getSharedCbctGlContext().getSharpenAmount();
		} catch (err) {
			clientLogger.debug("[CbctViewportRulerToolbar] GL context not initialized", err);
			return 0.0;
		}
	});

	useEffect(() => {
		if (sharpenAmount !== undefined) {
			setLocalSharpen(sharpenAmount);
		}
	}, [sharpenAmount]);

	const activeSharpen = sharpenAmount !== undefined ? sharpenAmount : localSharpen;

	const handleToggleSharpen = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			const next = getNextSharpenAmount(activeSharpen);
			setLocalSharpen(next);
			try {
				getSharedCbctGlContext().setSharpenAmount(next);
			} catch (err) {
				clientLogger.debug("[CbctViewportRulerToolbar] Failed to set GL sharpen amount", err);
			}
			onChangeSharpenAmount?.(next);
		},
		[activeSharpen, onChangeSharpenAmount],
	);

	const handleToggleRuler = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			if (!onSelectTool) return;
			onSelectTool(isRulerActive ? "crosshair" : "ruler");
		},
		[isRulerActive, onSelectTool],
	);

	const handleToggleAngle = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			if (!onSelectTool) return;
			onSelectTool(isAngleActive ? "crosshair" : "angle");
		},
		[isAngleActive, onSelectTool],
	);

	const handleClear = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			onClearRulers?.(viewportType);
		},
		[onClearRulers, viewportType],
	);

	const handleClearAngles = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			onClearAngles?.(viewportType);
		},
		[onClearAngles, viewportType],
	);

	return (
		<div
			className={`flex flex-col items-end gap-1 pointer-events-auto select-none ${className}`}
			data-testid={`cbct-ruler-toolbar-${viewportType}`}
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handleToggleRuler}
				className={`w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md backdrop-blur-sm shadow-xs ${
					isRulerActive
						? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)]"
						: "bg-[var(--paper-strong)]/90 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] border border-[var(--line)]"
				}`}
				title="Линейка [M]: измерение расстояния на срезе"
				aria-pressed={isRulerActive}
				aria-label="Линейка [M]"
				data-testid={`cbct-viewport-ruler-btn-${viewportType}`}
			>
				<Ruler className={`w-3.5 h-3.5 shrink-0 transition-colors ${isRulerActive ? "text-[var(--palette-teal-200)]" : "text-[var(--ink-muted)]"}`} />
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handleToggleAngle}
				className={`w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md backdrop-blur-sm shadow-xs ${
					isAngleActive
						? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)]"
						: "bg-[var(--paper-strong)]/90 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] border border-[var(--line)]"
				}`}
				title="Угломер [A]: измерение угла по 3 точкам"
				aria-pressed={isAngleActive}
				aria-label="Угломер [A]"
				data-testid={`cbct-viewport-angle-btn-${viewportType}`}
			>
				<Compass className={`w-3.5 h-3.5 shrink-0 transition-colors ${isAngleActive ? "text-[var(--palette-teal-200)]" : "text-[var(--ink-muted)]"}`} />
			</DenteButton>

			{showEndoCanalControl && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						if (onToggleEndoCanal) {
							onToggleEndoCanal();
						} else if (onSelectTool) {
							(onSelectTool as (t: string) => void)(isEndoActive ? "crosshair" : "endo_canal");
						}
					}}
					className={`w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md backdrop-blur-sm shadow-xs ${
						isEndoActive
							? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)]"
							: "bg-[var(--paper-strong)]/90 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] border border-[var(--line)]"
					}`}
					title="Эндо-калипер [E]: замер длины и кривизны корневого канала"
					aria-pressed={isEndoActive}
					aria-label="Эндо-калипер канала [E]"
					data-testid={`cbct-viewport-endo-canal-btn-${viewportType}`}
				>
					<Spline className={`w-3.5 h-3.5 shrink-0 transition-colors ${isEndoActive ? "text-[var(--palette-teal-200)]" : "text-[var(--ink-muted)]"}`} />
				</DenteButton>
			)}

			{endoCanalCount !== undefined && endoCanalCount > 0 && (
				<div
					className="h-7 min-h-[28px] max-h-[28px] px-2 py-0.5 rounded-md bg-[var(--paper-strong)]/95 border border-[var(--line)] backdrop-blur-sm text-xs font-mono flex items-center gap-1.5 shadow-xs"
					data-testid={`cbct-endo-count-${viewportType}`}
					title={`${endoCanalCount} замер(ов) канала на проекции ${viewportType}`}
				>
					<span className="w-1.5 h-1.5 rounded-full bg-[var(--palette-teal-300)]" />
					<span className="text-[var(--ink)] text-[10px] font-semibold">
						{endoCanalCount} кан.
					</span>
				</div>
			)}

			{endoCanalCount !== undefined && endoCanalCount > 0 && onClearEndoCanals && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onClearEndoCanals(viewportType);
					}}
					className="h-7 min-h-[28px] max-h-[28px] w-7 min-w-[28px] max-w-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md bg-[var(--paper-strong)]/90 hover:bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--ink-muted)] hover:text-[var(--danger)] border border-[var(--line)] backdrop-blur-sm shadow-xs"
					title="Очистить замеры каналов на этом срезе"
					aria-label="Очистить замеры каналов"
					data-testid={`cbct-clear-endo-btn-${viewportType}`}
				>
					<Trash2 className="w-3.5 h-3.5" />
				</DenteButton>
			)}

			{showSharpenControl && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleToggleSharpen}
					className={`w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md backdrop-blur-sm shadow-xs ${
						activeSharpen > 0
							? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)]"
							: "bg-[var(--paper-strong)]/90 text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] border border-[var(--line)]"
					}`}
					title={`Резкость костной структуры: ${activeSharpen <= 0.05 ? "0%" : activeSharpen <= 0.55 ? "50%" : "100%"}`}
					aria-label="Резкость структуры"
					data-testid={`cbct-viewport-sharpen-btn-${viewportType}`}
					leftIcon={<Sparkles className={`w-3.5 h-3.5 shrink-0 ${activeSharpen > 0 ? "text-[var(--palette-teal-200)]" : "text-[var(--ink-muted)]"}`} />}
				>
					<span className="sr-only">
						Резкость {activeSharpen <= 0.05 ? "0%" : activeSharpen <= 0.55 ? "50%" : "100%"}
					</span>
				</DenteButton>
			)}

			{summary.count > 0 && (
				<div
					className="h-7 min-h-[28px] max-h-[28px] px-2 py-0.5 rounded-md bg-[var(--paper-strong)]/95 border border-[var(--line)] backdrop-blur-sm text-xs font-mono flex items-center gap-1.5 shadow-xs"
					data-testid={`cbct-ruler-count-${viewportType}`}
					title={`${summary.count} замер(ов) на проекции ${viewportType}. Последний: ${summary.latestMm ?? 0} мм`}
				>
					<span className="w-1.5 h-1.5 rounded-full bg-[var(--palette-teal-300)]" />
					<span className="text-[var(--ink-muted)] text-[10px] font-semibold">
						{summary.count} зам.
					</span>
					{summary.latestMm !== null && (
						<span className="text-[var(--ink)] font-semibold text-[11px]">
							{formatRulerDistanceMm(summary.latestMm)}
						</span>
					)}
				</div>
			)}

			{summary.count > 0 && onClearRulers && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleClear}
					className="h-7 min-h-[28px] max-h-[28px] w-7 min-w-[28px] max-w-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md bg-[var(--paper-strong)]/90 hover:bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--ink-muted)] hover:text-[var(--danger)] border border-[var(--line)] backdrop-blur-sm shadow-xs"
					title="Очистить все замеры линейки на этом срезе"
					aria-label="Очистить замеры"
					data-testid={`cbct-clear-rulers-btn-${viewportType}`}
				>
					<Trash2 className="w-3.5 h-3.5" />
				</DenteButton>
			)}

			{angleSummary.count > 0 && (
				<div
					className="h-7 min-h-[28px] max-h-[28px] px-2 py-0.5 rounded-md bg-[var(--paper-strong)]/95 border border-[var(--line)] backdrop-blur-sm text-xs font-mono flex items-center gap-1.5 shadow-xs"
					data-testid={`cbct-angle-count-${viewportType}`}
					title={`${angleSummary.count} замер(ов) угла на проекции ${viewportType}. Последний: ${angleSummary.latestDeg ?? 0}°`}
				>
					<span className="w-1.5 h-1.5 rounded-full bg-[var(--palette-teal-300)]" />
					<span className="text-[var(--ink-muted)] text-[10px] font-semibold">
						{angleSummary.count} угл.
					</span>
					{angleSummary.latestDeg !== null && (
						<span className="text-[var(--ink)] font-semibold text-[11px]">
							{angleSummary.latestDeg}°
						</span>
					)}
				</div>
			)}

			{angleSummary.count > 0 && onClearAngles && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleClearAngles}
					className="h-7 min-h-[28px] max-h-[28px] w-7 min-w-[28px] max-w-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] max-md:max-w-[44px] max-md:max-h-[44px] rounded-md bg-[var(--paper-strong)]/90 hover:bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--ink-muted)] hover:text-[var(--danger)] border border-[var(--line)] backdrop-blur-sm shadow-xs"
					title="Очистить все замеры углов на этом срезе"
					aria-label="Очистить углы"
					data-testid={`cbct-clear-angles-btn-${viewportType}`}
				>
					<Trash2 className="w-3.5 h-3.5" />
				</DenteButton>
			)}
		</div>
	);
};

export default CbctViewportRulerToolbar;
