/**
 * CbctTrgFromCtWorkspace.tsx — Тёмное рабочее пространство «ТРГ из КТ».
 *
 * Режимы: Две стороны | Правая | Левая | Прямая.
 * Показывает реальные ортографические проекции из `CbctVoxelVolume`,
 * линейку 10 мм в углу каждого кадра, фактическое расхождение половин (мм)
 * и правую панель управления с переходом в цефалометрию и печатью А4.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AlertCircle,
	Crosshair,
	Maximize2,
	Printer,
	RotateCcw,
	SlidersHorizontal,
	Sparkles,
} from "lucide-react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DenteButton, DenteSegmented, DenteSlider, type DenteSegmentedOption } from "../../../ui";
import {
	alignTrgHeadMidline,
	applyTrgToneMapping,
	buildCbctTrgProjection,
	buildCbctTrgRawProjection,
	computeTrgAutoDensity,
	encodeTrgFrameToPngDataUrl,
	evaluateTrgFov,
	formatRuNumber,
	isValidTrgVolume,
	releaseTrgScratchBuffers,
	type TrgDisplayMode,
	type TrgProjectionFrame,
	type TrgRenderPreset,
	type TrgViewId,
} from "./cbctTrgProjection";
import { printTrgReportA4, type TrgReportFrameEntry } from "./cbctTrgPrintReport";

export interface CbctTrgFromCtWorkspaceProps {
	readonly volume: CbctVoxelVolume | null;
	readonly patientDisplayName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly initialDisplayMode?: TrgDisplayMode | undefined;
	readonly onOpenCephalometry?: ((payload: {
		readonly imageUrl: string;
		readonly scaleMmPerPixel: number;
		readonly view: TrgViewId;
	}) => void) | undefined;
}

const DISPLAY_MODES: readonly DenteSegmentedOption<TrgDisplayMode>[] = [
	{ value: "dual", label: "Две стороны", testId: "cbct-trg-mode-dual" },
	{ value: "right", label: "Правая", testId: "cbct-trg-mode-right" },
	{ value: "left", label: "Левая", testId: "cbct-trg-mode-left" },
	{ value: "ap", label: "Прямая", testId: "cbct-trg-mode-ap" },
];

const RENDER_PRESETS: readonly DenteSegmentedOption<TrgRenderPreset>[] = [
	{
		value: "balanced",
		label: "Баланс",
		title: "Сбалансированный профиль: кость, корни и контур профиля",
		testId: "cbct-trg-preset-balanced",
	},
	{
		value: "bone",
		label: "Кость",
		title: "Кость и корни: повышенный контраст кортикальных контуров",
		testId: "cbct-trg-preset-bone",
	},
	{
		value: "soft_profile",
		label: "Профиль",
		title: "Мягкий профиль: выделение контура носа и губ",
		testId: "cbct-trg-preset-soft-profile",
	},
];

interface TrgCanvasViewportProps {
	readonly frame: TrgProjectionFrame | null;
	readonly zoom: number;
}

const TRG_PREVIEW_MAX_OUTPUT_DIM = 160;
const TRG_PREVIEW_RAY_SAMPLES_CAP = 48;
const TRG_TILT_SETTLE_MS = 140;

const TrgCanvasViewport: React.FC<TrgCanvasViewportProps> = ({ frame, zoom }) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const imageDataRef = useRef<ImageData | null>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !frame) return;
		if (canvas.width !== frame.widthPx || canvas.height !== frame.heightPx) {
			canvas.width = frame.widthPx;
			canvas.height = frame.heightPx;
		}
		const ctx = canvas.getContext("2d");
		if (!ctx || typeof ImageData === "undefined") return;
		let imgData = imageDataRef.current;
		if (!imgData || imgData.width !== frame.widthPx || imgData.height !== frame.heightPx) {
			imgData = ctx.createImageData(frame.widthPx, frame.heightPx);
			imageDataRef.current = imgData;
		}
		imgData.data.set(frame.rgba);
		ctx.putImageData(imgData, 0, 0);
	}, [frame]);

	useEffect(() => {
		return () => {
			imageDataRef.current = null;
		};
	}, []);

	if (!frame) {
		return (
			<div className="flex-1 flex items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)] text-xs text-[var(--palette-graphite-300)] p-4 text-center">
				Проекция формируется после загрузки объёма КТ
			</div>
		);
	}

	const scaleWidthPct = Math.max(
		6,
		Math.min(45, (frame.scaleBar.lengthPx / Math.max(1, frame.widthPx)) * 100),
	);

	return (
		<section
			className="flex-1 min-w-0 min-h-[220px] flex flex-col rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-950)] overflow-hidden"
			data-testid={`cbct-trg-viewport-${frame.view}`}
			aria-label={frame.titleRu}
		>
			<div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)] bg-[var(--palette-graphite-850)]">
				<span className="text-xs font-semibold text-[var(--palette-graphite-100)] truncate">{frame.titleRu}</span>
				<span className="font-mono text-[11px] font-semibold text-[var(--palette-teal-300)] shrink-0">
					{frame.orientation.sideBadgeRu}
				</span>
			</div>

			<div className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-black p-2">
				<canvas
					ref={canvasRef}
					width={frame.widthPx}
					height={frame.heightPx}
					style={{ transform: zoom !== 1 ? `scale(${zoom})` : undefined }}
					className="w-auto h-full max-w-full max-h-full object-contain transition-transform duration-150"
					data-testid={`cbct-trg-canvas-${frame.view}`}
				/>

				<span className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--palette-graphite-950)_78%,transparent)] font-mono text-[10px] font-semibold text-[var(--palette-graphite-200)]">
					{frame.orientation.top}
				</span>
				<span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--palette-graphite-950)_78%,transparent)] font-mono text-[10px] font-semibold text-[var(--palette-graphite-200)]">
					{frame.orientation.bottom}
				</span>
				<span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--palette-graphite-950)_78%,transparent)] font-mono text-[10px] font-semibold text-[var(--palette-graphite-200)]">
					{frame.orientation.left}
				</span>
				<span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-[color-mix(in_srgb,var(--palette-graphite-950)_78%,transparent)] font-mono text-[10px] font-semibold text-[var(--palette-graphite-200)]">
					{frame.orientation.right}
				</span>

				{frame.scaleBar.lengthMm > 0 && (
					<div
						className="pointer-events-none absolute right-3 bottom-3 flex flex-col items-center gap-0.5"
						style={{ width: `${scaleWidthPct.toFixed(1)}%`, minWidth: "42px" }}
						data-testid={`cbct-trg-scale-bar-${frame.view}`}
					>
						<span className="font-mono text-[10px] font-semibold text-[var(--palette-graphite-100)] drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)] whitespace-nowrap">
							{frame.scaleBar.labelRu}
						</span>
						<div className="w-full h-1.5 border-x border-b-2 border-[var(--palette-graphite-100)] shadow-[0_1px_2px_rgba(0,0,0,0.85)]" />
					</div>
				)}
			</div>

			<div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1 border-t border-[var(--line)] bg-[var(--palette-graphite-900)] text-[11px] text-[var(--palette-graphite-300)]">
				<span className="truncate">{frame.slabRangeLabelRu}</span>
				<span className="font-mono tabular-nums shrink-0">
					{formatRuNumber(frame.physicalWidthMm, 0)}×{formatRuNumber(frame.physicalHeightMm, 0)} мм
				</span>
			</div>
		</section>
	);
};

export const CbctTrgFromCtWorkspace: React.FC<CbctTrgFromCtWorkspaceProps> = ({
	volume,
	patientDisplayName = "",
	initialDisplayMode = "dual",
	onOpenCephalometry,
}) => {
	const [displayMode, setDisplayMode] = useState<TrgDisplayMode>(initialDisplayMode);
	const [tiltDeg, setTiltDeg] = useState<number>(0);
	const [isTiltPreviewActive, setIsTiltPreviewActive] = useState<boolean>(false);
	const tiltSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [density, setDensity] = useState<number>(1.0);
	const [gamma, setGamma] = useState<number>(1.0);
	const [renderPreset, setRenderPreset] = useState<TrgRenderPreset>("balanced");
	const [zoom, setZoom] = useState<number>(1.0);
	const [realignNonce, setRealignNonce] = useState<number>(0);
	const [noticeRu, setNoticeRu] = useState<string | null>(null);

	useEffect(() => {
		return () => {
			if (tiltSettleTimerRef.current !== null) {
				clearTimeout(tiltSettleTimerRef.current);
				tiltSettleTimerRef.current = null;
			}
			releaseTrgScratchBuffers();
		};
	}, []);

	const handleTiltChange = useCallback((nextTilt: number) => {
		setTiltDeg(nextTilt);
		setIsTiltPreviewActive(true);
		if (tiltSettleTimerRef.current !== null) {
			clearTimeout(tiltSettleTimerRef.current);
		}
		tiltSettleTimerRef.current = setTimeout(() => {
			tiltSettleTimerRef.current = null;
			setIsTiltPreviewActive(false);
		}, TRG_TILT_SETTLE_MS);
	}, []);

	const settleTiltPreview = useCallback(() => {
		if (tiltSettleTimerRef.current !== null) {
			clearTimeout(tiltSettleTimerRef.current);
			tiltSettleTimerRef.current = null;
		}
		setIsTiltPreviewActive(false);
	}, []);

	const hasVolume = isValidTrgVolume(volume);

	const alignment = useMemo(() => {
		// realignNonce позволяет пользователю явно перезапустить выравнивание
		void realignNonce;
		return alignTrgHeadMidline(volume);
	}, [volume, realignNonce]);

	const autoPitchDeg = alignment.pitchSource === "occlusal_plane" ? alignment.pitchDeg : 0;
	const effectiveTiltDeg = Math.max(-20, Math.min(20, autoPitchDeg + tiltDeg));

	const fovEval = useMemo(() => evaluateTrgFov(volume), [volume]);

	const activeViews: readonly TrgViewId[] = useMemo(() => {
		if (displayMode === "dual") return ["right", "left"];
		return [displayMode];
	}, [displayMode]);

	// Фаза 1: кэшируем дорогую 3D-проекцию оптической толщины БЕЗ density/gamma.
	// Во время активного сдвига угла наклона используем черновой проход; по завершении — полное разрешение.
	const rawResolutionOpts = isTiltPreviewActive
		? { maxOutputDim: TRG_PREVIEW_MAX_OUTPUT_DIM, raySamplesCap: TRG_PREVIEW_RAY_SAMPLES_CAP }
		: {};

	const rightRaw = useMemo(() => {
		if (!hasVolume || !volume) return null;
		if (!activeViews.includes("right")) return null;
		return buildCbctTrgRawProjection(volume, {
			view: "right",
			midlineXMm: alignment.midlineXMm,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
			tiltDeg: effectiveTiltDeg,
			...rawResolutionOpts,
		});
	}, [hasVolume, volume, activeViews, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, effectiveTiltDeg, isTiltPreviewActive]);

	const leftRaw = useMemo(() => {
		if (!hasVolume || !volume) return null;
		if (!activeViews.includes("left")) return null;
		return buildCbctTrgRawProjection(volume, {
			view: "left",
			midlineXMm: alignment.midlineXMm,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
			tiltDeg: effectiveTiltDeg,
			...rawResolutionOpts,
		});
	}, [hasVolume, volume, activeViews, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, effectiveTiltDeg, isTiltPreviewActive]);

	const apRaw = useMemo(() => {
		if (!hasVolume || !volume) return null;
		if (!activeViews.includes("ap")) return null;
		return buildCbctTrgRawProjection(volume, {
			view: "ap",
			midlineXMm: alignment.midlineXMm,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
			tiltDeg: effectiveTiltDeg,
			...rawResolutionOpts,
		});
	}, [hasVolume, volume, activeViews, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, effectiveTiltDeg, isTiltPreviewActive]);

	// Фаза 2: мгновенный 2D tone-mapping по 2048-точечному LUT (без повторной 3D-трассировки)
	const rightFrame = useMemo(
		() => (rightRaw ? applyTrgToneMapping(rightRaw, { density, gamma, preset: renderPreset }) : null),
		[rightRaw, density, gamma, renderPreset],
	);
	const leftFrame = useMemo(
		() => (leftRaw ? applyTrgToneMapping(leftRaw, { density, gamma, preset: renderPreset }) : null),
		[leftRaw, density, gamma, renderPreset],
	);
	const apFrame = useMemo(
		() => (apRaw ? applyTrgToneMapping(apRaw, { density, gamma, preset: renderPreset }) : null),
		[apRaw, density, gamma, renderPreset],
	);

	const handleAutoDensity = useCallback(() => {
		const targetView: TrgViewId = displayMode === "left" ? "left" : displayMode === "ap" ? "ap" : "right";
		const res = computeTrgAutoDensity(volume, {
			view: targetView,
			midlineXMm: alignment.midlineXMm,
			tiltDeg: effectiveTiltDeg,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
		});
		setDensity(res.density);
		setGamma(res.gamma);
		setNoticeRu(res.summaryRu);
	}, [volume, displayMode, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, effectiveTiltDeg]);

	const handleFit = useCallback(() => {
		settleTiltPreview();
		setZoom(1.0);
		setTiltDeg(0);
		setNoticeRu("Масштаб и наклон сброшены.");
	}, [settleTiltPreview]);

	const handleRealign = useCallback(() => {
		settleTiltPreview();
		setRealignNonce((n) => n + 1);
		setTiltDeg(0);
		setNoticeRu("Положение головы пересчитано по средней линии.");
	}, [settleTiltPreview]);

	const handleOpenCeph = useCallback(() => {
		if (!hasVolume || !volume || !onOpenCephalometry) return;
		const preferredView: TrgViewId = displayMode === "left" ? "left" : displayMode === "ap" ? "ap" : "right";
		const frame =
			preferredView === "right"
				? rightFrame
				: preferredView === "left"
					? leftFrame
					: apFrame;
		const built = frame ?? buildCbctTrgProjection(volume, {
			view: preferredView,
			midlineXMm: alignment.midlineXMm,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
			tiltDeg: effectiveTiltDeg,
			density,
			gamma,
			preset: renderPreset,
		});
		const dataUrl = encodeTrgFrameToPngDataUrl(built);
		if (!built || !dataUrl) {
			setNoticeRu("Не удалось подготовить снимок для цефалометрии. Повторите попытку.");
			return;
		}
		onOpenCephalometry({
			imageUrl: dataUrl,
			scaleMmPerPixel: built.scaleMmPerPixelX,
			view: built.view,
		});
	}, [hasVolume, volume, onOpenCephalometry, displayMode, rightFrame, leftFrame, apFrame, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, effectiveTiltDeg, density, gamma, renderPreset]);

	const handlePrintReport = useCallback(() => {
		if (!hasVolume || !volume) {
			setNoticeRu("Сначала загрузите снимок КТ, чтобы сформировать отчёт ТРГ.");
			return;
		}
		const targetViews: readonly TrgViewId[] = displayMode === "dual" ? ["right", "left", "ap"] : [displayMode];
		const entries: TrgReportFrameEntry[] = [];
		for (const v of targetViews) {
			const existing = v === "right" ? rightFrame : v === "left" ? leftFrame : apFrame;
			const frame = existing ?? buildCbctTrgProjection(volume, {
				view: v,
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				tiltDeg: effectiveTiltDeg,
				density,
				gamma,
				preset: renderPreset,
			});
			const dataUrl = encodeTrgFrameToPngDataUrl(frame);
			if (frame && dataUrl) {
				entries.push({
					titleRu: frame.titleRu,
					dataUrl,
					scaleLabelRu: frame.scaleBar.labelRu,
					scaleBarWidthPercent: (frame.scaleBar.lengthPx / Math.max(1, frame.widthPx)) * 100,
					slabRangeLabelRu: frame.slabRangeLabelRu,
					sideBadgeRu: frame.orientation.sideBadgeRu,
				});
			}
		}
		const result = printTrgReportA4({
			patientName: patientDisplayName,
			halfDiscrepancyMm: alignment.halfDiscrepancyMm,
			yawDeg: alignment.yawDeg,
			rollDeg: alignment.rollDeg,
			tiltDeg: effectiveTiltDeg,
			density,
			fovNoteRu: fovEval?.isLimited ? fovEval.bannerRu : null,
			frames: entries,
		});
		setNoticeRu(result.messageRu);
	}, [hasVolume, volume, displayMode, rightFrame, leftFrame, apFrame, alignment.midlineXMm, alignment.yawDeg, alignment.rollDeg, alignment.halfDiscrepancyMm, effectiveTiltDeg, density, gamma, renderPreset, patientDisplayName, fovEval]);

	if (!hasVolume) {
		return (
			<div
				className="flex-1 flex flex-col items-center justify-center bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] p-6 text-center gap-2"
				data-testid="cbct-workspace-trg-empty"
			>
				<Crosshair className="w-8 h-8 text-[var(--palette-teal-300)]" />
				<h3 className="text-sm font-semibold">ТРГ из КТ пока недоступна</h3>
				<p className="text-xs text-[var(--palette-graphite-300)] max-w-sm">
					Загрузите исследование КЛКТ, чтобы построить боковые и прямую проекции черепа с калиброванной линейкой 10 мм.
				</p>
			</div>
		);
	}

	return (
		<div
			className="flex-1 flex flex-col md:flex-row min-h-0 min-w-0 w-full h-full bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] overflow-x-clip overflow-y-auto md:overflow-hidden"
			data-testid="cbct-workspace-trg-root"
		>
			{/* Левая основная зона проекций (>= 70% ширины на ПК) */}
			<div className="flex-1 flex flex-col min-w-0 min-h-0 p-2 gap-2">
				<div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
					<div data-testid="cbct-trg-mode-segmented" className="max-w-full overflow-x-auto">
						<DenteSegmented
							options={DISPLAY_MODES}
							value={displayMode}
							onChange={setDisplayMode}
							size="sm"
							ariaLabel="Режим проекции ТРГ"
						/>
					</div>

					<span className="text-[11px] text-[var(--palette-graphite-300)] hidden sm:inline">
						Ортографическая суммарная проекция с выделением контуров кости
					</span>
				</div>

				{fovEval?.isLimited && fovEval.bannerRu && (
					<div
						role="status"
						data-testid="cbct-trg-fov-warning"
						className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn-fg)]"
					>
						<AlertCircle className="w-4 h-4 text-current shrink-0" />
						<span>{fovEval.bannerRu}</span>
					</div>
				)}

				<div
					className={`flex-1 min-h-0 grid gap-2 ${
						displayMode === "dual" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
					}`}
				>
					{displayMode === "dual" && (
						<>
							<TrgCanvasViewport frame={rightFrame} zoom={zoom} />
							<TrgCanvasViewport frame={leftFrame} zoom={zoom} />
						</>
					)}
					{displayMode === "right" && <TrgCanvasViewport frame={rightFrame} zoom={zoom} />}
					{displayMode === "left" && <TrgCanvasViewport frame={leftFrame} zoom={zoom} />}
					{displayMode === "ap" && <TrgCanvasViewport frame={apFrame} zoom={zoom} />}
				</div>
			</div>

			{/* Правая панель управления (<= 300px, спокойный клинический русский без дев-сленга) */}
			<aside
				className="w-full md:w-[300px] shrink-0 flex flex-col border-t md:border-t-0 md:border-l border-[var(--line)] bg-[var(--paper-strong)] overflow-y-auto"
				data-testid="cbct-trg-control-panel"
			>
				<div className="p-2.5 flex flex-col gap-3 flex-1">
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2.5 flex flex-col gap-2">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
							<Crosshair className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
							<span>Положение головы</span>
						</div>
						<div
							className="text-xs text-[var(--ink-2)] leading-relaxed"
							data-testid="cbct-trg-alignment-summary"
						>
							{alignment.summaryRu}
						</div>
						{alignment.ok && (
							<div
								className={`grid gap-1.5 text-[11px] font-mono tabular-nums ${
									alignment.pitchSource === "occlusal_plane" ? "grid-cols-2" : "grid-cols-3"
								}`}
							>
								<div className="rounded-md bg-[var(--paper-soft)] border border-[var(--line)] px-2 py-1 text-center">
									<div className="text-[var(--ink-muted)] font-sans text-[10px]">Разброс</div>
									<div className="font-semibold text-[var(--ink)]">{formatRuNumber(alignment.halfDiscrepancyMm, 1)} мм</div>
								</div>
								<div className="rounded-md bg-[var(--paper-soft)] border border-[var(--line)] px-2 py-1 text-center">
									<div className="text-[var(--ink-muted)] font-sans text-[10px]">Поворот</div>
									<div className="font-semibold text-[var(--ink)]">{formatRuNumber(alignment.yawDeg, 1)}°</div>
								</div>
								<div className="rounded-md bg-[var(--paper-soft)] border border-[var(--line)] px-2 py-1 text-center">
									<div className="text-[var(--ink-muted)] font-sans text-[10px]">Крен</div>
									<div className="font-semibold text-[var(--ink)]">{formatRuNumber(alignment.rollDeg, 1)}°</div>
								</div>
								{alignment.pitchSource === "occlusal_plane" && (
									<div
										className="rounded-md bg-[var(--paper-soft)] border border-[var(--line)] px-2 py-1 text-center"
										data-testid="cbct-trg-kpi-pitch"
									>
										<div className="text-[var(--ink-muted)] font-sans text-[10px]">Наклон</div>
										<div className="font-semibold text-[var(--ink)]">{formatRuNumber(alignment.pitchDeg, 1)}°</div>
									</div>
								)}
							</div>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleRealign}
							data-testid="cbct-trg-realign-btn"
							className="w-full h-9 max-md:min-h-[44px] max-md:h-11"
							leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
						>
							<span>Выровнять заново</span>
						</DenteButton>
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2.5 flex flex-col gap-3">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
							<SlidersHorizontal className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
							<span>Настройка снимка</span>
						</div>

						<div className="flex flex-col gap-1" data-testid="cbct-trg-preset-segmented">
							<span className="text-xs text-[var(--ink-2)]">Профиль отображения</span>
							<DenteSegmented
								options={RENDER_PRESETS}
								value={renderPreset}
								onChange={setRenderPreset}
								size="sm"
								fullWidth
								ariaLabel="Профиль отображения ТРГ"
							/>
						</div>

						<div
							className="flex flex-col gap-1"
							onPointerUp={settleTiltPreview}
							onPointerCancel={settleTiltPreview}
							onMouseUp={settleTiltPreview}
							onTouchEnd={settleTiltPreview}
							onBlur={settleTiltPreview}
						>
							<div className="flex items-center justify-between text-xs">
								<span className="text-[var(--ink-2)]">Наклон</span>
								<span className="font-mono tabular-nums text-[var(--ink)]">{formatRuNumber(tiltDeg, 1)}°</span>
							</div>
							<DenteSlider
								min={-20}
								max={20}
								step={0.5}
								value={tiltDeg}
								onChange={handleTiltChange}
								ariaLabel="Наклон проекции ТРГ"
								testId="cbct-trg-tilt-slider"
							/>
						</div>

						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-xs">
								<span className="text-[var(--ink-2)]">Плотность</span>
								<span className="font-mono tabular-nums text-[var(--ink)]">{formatRuNumber(density, 2)}</span>
							</div>
							<DenteSlider
								min={0.3}
								max={2.4}
								step={0.05}
								value={density}
								onChange={(v) => setDensity(v)}
								ariaLabel="Плотность проекции ТРГ"
								testId="cbct-trg-density-slider"
							/>
						</div>

						<div className="flex flex-col gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleAutoDensity}
								data-testid="cbct-trg-auto-density-btn"
								className="w-full h-9 max-md:min-h-[44px] max-md:h-11"
								leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
							>
								<span>Автоплотность</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleFit}
								data-testid="cbct-trg-fit-btn"
								className="w-full h-9 max-md:min-h-[44px] max-md:h-11"
								leftIcon={<Maximize2 className="w-4 h-4 shrink-0" />}
							>
								<span>Вписать</span>
							</DenteButton>
						</div>
					</div>

					{noticeRu && (
						<div
							role="status"
							data-testid="cbct-trg-notice"
							className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-2 text-xs text-[var(--ink-2)]"
						>
							{noticeRu}
						</div>
					)}
				</div>

				<div className="p-3 border-t border-[var(--line)] bg-[var(--paper-strong)] flex flex-col gap-2 shrink-0">
					{onOpenCephalometry && (
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={handleOpenCeph}
							data-testid="cbct-trg-open-ceph-btn"
							className="w-full h-9 max-md:min-h-[44px] max-md:h-11"
						>
							<span>Открыть расчёт ТРГ</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant={onOpenCephalometry ? "secondary" : "primary"}
						size="md"
						onClick={handlePrintReport}
						data-testid="cbct-trg-print-report-btn"
						className="w-full h-9 max-md:min-h-[44px] max-md:h-11"
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					>
						<span>Печать отчёта ТРГ</span>
					</DenteButton>
				</div>
			</aside>
		</div>
	);
};
