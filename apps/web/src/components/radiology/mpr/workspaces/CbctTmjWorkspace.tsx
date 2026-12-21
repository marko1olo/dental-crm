/**
 * CbctTmjWorkspace.tsx — Рабочее пространство ВНЧС (2×2: правый и левый мыщелки в сагиттальной и корональной плоскостях).
 *
 * Переиспользует:
 * - `analyzeTmjCondyle`, `computeTmjBilateralAsymmetry` из `../cbctTmjCondyleMath`
 * - `extractMprSlice` из `../../cbctOrthogonalSliceMath`
 * - `evaluateCbctFov` из `../cbctFovAwareness`
 * - `DenteBadge`, `DenteButton`, `DenteSlider` из `../../../ui`
 *
 * Без выдуманных чисел: при ошибке сегментации или малом поле показывает честную причину без блокировки просмотра.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { extractMprSlice } from "../../cbctOrthogonalSliceMath";
import { evaluateCbctFov } from "../cbctFovAwareness";
import {
	analyzeTmjCondyle,
	computeTmjBilateralAsymmetry,
	type TmjCondyleAnalysisResult,
	type TmjJointSpaceMeasurement,
	type TmjSide,
} from "../cbctTmjCondyleMath";
import { DenteBadge, DenteButton, DenteSlider, type DenteBadgeTone } from "../../../ui";

export interface CbctTmjWorkspaceProps {
	readonly volume: CbctVoxelVolume | null;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly patientDisplayName?: string | undefined;
	readonly initialRightSeedMm?: Point3D | null | undefined;
	readonly initialLeftSeedMm?: Point3D | null | undefined;
	readonly boneThresholdHu?: number | undefined;
}

function fmtMm(value: number | null | undefined, digits = 2): string {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value.toFixed(digits).replace(".", ",")} мм`;
}

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function getVolumeBoundsMm(volume: CbctVoxelVolume): {
	readonly minX: number;
	readonly maxX: number;
	readonly minY: number;
	readonly maxY: number;
	readonly minZ: number;
	readonly maxZ: number;
} {
	return {
		minX: volume.originMm.x,
		maxX: volume.originMm.x + Math.max(0, volume.dimensions.width - 1) * volume.spacingMm.x,
		minY: volume.originMm.y,
		maxY: volume.originMm.y + Math.max(0, volume.dimensions.height - 1) * volume.spacingMm.y,
		minZ: volume.originMm.z,
		maxZ: volume.originMm.z + Math.max(0, volume.dimensions.depth - 1) * volume.spacingMm.z,
	};
}

function defaultSeedForSide(volume: CbctVoxelVolume, side: TmjSide): Point3D {
	const b = getVolumeBoundsMm(volume);
	const spanX = b.maxX - b.minX;
	const spanY = b.maxY - b.minY;
	const spanZ = b.maxZ - b.minZ;
	// Right condyle sits on patient's right (-X in LPS), left condyle on patient's left (+X in LPS)
	const xFrac = side === "right" ? 0.2 : 0.8;
	return {
		x: Number((b.minX + spanX * xFrac).toFixed(1)),
		y: Number((b.minY + spanY * 0.68).toFixed(1)),
		z: Number((b.minZ + spanZ * 0.72).toFixed(1)),
	};
}

function statusTone(status: TmjJointSpaceMeasurement["status"]): DenteBadgeTone {
	if (status === "normal") return "success";
	if (status === "narrowed" || status === "widened") return "warning";
	return "neutral";
}

interface TmjSliceCanvasProps {
	readonly volume: CbctVoxelVolume;
	readonly plane: "sagittal" | "coronal";
	readonly seedMm: Point3D;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly label: string;
	readonly testId: string;
	readonly onPickPoint?: ((next: Point3D) => void) | undefined;
}

const TmjSliceCanvas: React.FC<TmjSliceCanvasProps> = ({
	volume,
	plane,
	seedMm,
	windowWidth,
	windowLevel,
	label,
	testId,
	onPickPoint,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !volume.data || volume.isDisposed) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const sliceIdx =
			plane === "sagittal"
				? clamp(Math.round((seedMm.x - volume.originMm.x) / volume.spacingMm.x), 0, volume.dimensions.width - 1)
				: clamp(Math.round((seedMm.y - volume.originMm.y) / volume.spacingMm.y), 0, volume.dimensions.height - 1);

		const result = extractMprSlice(volume, plane, sliceIdx, {
			windowWidth,
			windowLevel,
			slabMode: "average",
			slabThicknessMm: 1.5,
		});
		const w = result.metadata.widthPx;
		const h = result.metadata.heightPx;
		if (w <= 0 || h <= 0) return;

		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		const imgData = ctx.createImageData(w, h);
		imgData.data.set(result.data);
		ctx.putImageData(imgData, 0, 0);

		// Draw subtle crosshair at active condyle seed
		const crossX =
			plane === "sagittal"
				? clamp((seedMm.y - volume.originMm.y) / volume.spacingMm.y, 0, w - 1)
				: clamp((seedMm.x - volume.originMm.x) / volume.spacingMm.x, 0, w - 1);
		const crossY = clamp(h - 1 - (seedMm.z - volume.originMm.z) / volume.spacingMm.z, 0, h - 1);

		ctx.strokeStyle = "rgba(13, 148, 136, 0.85)";
		ctx.lineWidth = Math.max(1, Math.min(w, h) / 220);
		ctx.beginPath();
		ctx.moveTo(crossX, 0);
		ctx.lineTo(crossX, h);
		ctx.moveTo(0, crossY);
		ctx.lineTo(w, crossY);
		ctx.stroke();

		ctx.beginPath();
		ctx.arc(crossX, crossY, Math.max(3, Math.min(w, h) / 60), 0, Math.PI * 2);
		ctx.stroke();
	}, [volume, plane, seedMm, windowWidth, windowLevel]);

	const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
		if (!onPickPoint) return;
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
		const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
		const b = getVolumeBoundsMm(volume);
		const zMm = Number((b.maxZ - ny * (b.maxZ - b.minZ)).toFixed(1));
		if (plane === "sagittal") {
			const yMm = Number((b.minY + nx * (b.maxY - b.minY)).toFixed(1));
			onPickPoint({ x: seedMm.x, y: yMm, z: zMm });
		} else {
			const xMm = Number((b.minX + nx * (b.maxX - b.minX)).toFixed(1));
			onPickPoint({ x: xMm, y: seedMm.y, z: zMm });
		}
	};

	return (
		<div
			className="relative bg-black rounded-lg border border-[var(--line)] overflow-hidden min-h-[160px] flex items-center justify-center"
			data-testid={testId}
		>
			<canvas
				ref={canvasRef}
				onClick={handleClick}
				className="w-full h-full object-contain cursor-crosshair block"
				aria-label={label}
			/>
			<span className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/75 border border-white/15 px-2 py-0.5 text-[11px] font-medium text-slate-100">
				{label}
			</span>
		</div>
	);
};

interface TmjJointCardProps {
	readonly sideLabel: string;
	readonly sideKey: TmjSide;
	readonly result: TmjCondyleAnalysisResult;
	readonly seedMm: Point3D;
}

const TmjJointCard: React.FC<TmjJointCardProps> = ({ sideLabel, sideKey, result, seedMm }) => {
	const spaces: readonly TmjJointSpaceMeasurement[] = result.ok
		? [result.anteriorSpaceAjs, result.superiorSpaceSjs, result.posteriorSpacePjs]
		: [];

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-2"
			data-testid={`cbct-tmj-card-${sideKey}`}
		>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)]">{sideLabel}</span>
				<span className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)]">
					{`${seedMm.x.toFixed(1).replace(".", ",")} / ${seedMm.y.toFixed(1).replace(".", ",")} / ${seedMm.z.toFixed(1).replace(".", ",")} мм`}
				</span>
			</div>

			{!result.ok ? (
				<div
					className="text-xs text-[var(--ink-2)] rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2"
					data-testid={`cbct-tmj-error-${sideKey}`}
				>
					{result.reasonRu}
				</div>
			) : (
				<>
					<div className="flex flex-col gap-1.5">
						{spaces.map((space) => (
							<div
								key={space.direction}
								className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0"
							>
								<span className="text-[11px] text-[var(--ink-muted)] leading-tight">
									{space.labelRu}
								</span>
								<div className="flex items-center gap-2 shrink-0">
									<span className="font-mono tabular-nums text-xs font-semibold text-[var(--ink)] whitespace-nowrap">
										{fmtMm(space.distanceMm)}
									</span>
									<DenteBadge tone={statusTone(space.status)} className="text-[10px] h-5 px-1.5">
										{space.statusLabelRu}
									</DenteBadge>
								</div>
							</div>
						))}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line)]">
						<span>
							Объём головки:{" "}
							<strong className="font-mono tabular-nums text-[var(--ink)]">
								{result.condyleVolumeMm3.toFixed(1).replace(".", ",")} мм³
							</strong>
						</span>
						<span>
							Плотность:{" "}
							<strong className="font-mono tabular-nums text-[var(--ink)]">
								{Math.round(result.meanHu)} HU
							</strong>
						</span>
						<span>
							Отношение З/П:{" "}
							<strong className="font-mono tabular-nums text-[var(--ink)]">
								{result.pjsOverAjsRatio !== null ? result.pjsOverAjsRatio.toFixed(2).replace(".", ",") : "—"}
							</strong>
						</span>
					</div>
					{result.warningRu && (
						<p className="m-0 text-[11px] text-[var(--warn-fg,#b45309)]">{result.warningRu}</p>
					)}
				</>
			)}
		</div>
	);
};

export const CbctTmjWorkspace: React.FC<CbctTmjWorkspaceProps> = ({
	volume,
	windowWidth = 2600,
	windowLevel = 720,
	patientDisplayName,
	initialRightSeedMm,
	initialLeftSeedMm,
	boneThresholdHu,
}) => {
	const hasValidVolume = Boolean(
		volume &&
			volume.data &&
			!volume.isDisposed &&
			volume.dimensions.width >= 2 &&
			volume.dimensions.height >= 2 &&
			volume.dimensions.depth >= 2 &&
			volume.spacingMm.x > 0 &&
			volume.spacingMm.y > 0 &&
			volume.spacingMm.z > 0,
	);
	const volumeId = volume?.id ?? "";

	const [rightSeed, setRightSeed] = useState<Point3D>(() =>
		initialRightSeedMm ?? (volume ? defaultSeedForSide(volume, "right") : { x: 0, y: 0, z: 0 }),
	);
	const [leftSeed, setLeftSeed] = useState<Point3D>(() =>
		initialLeftSeedMm ?? (volume ? defaultSeedForSide(volume, "left") : { x: 0, y: 0, z: 0 }),
	);
	const [activeSide, setActiveSide] = useState<TmjSide>("right");

	useEffect(() => {
		if (!volume) return;
		setRightSeed(initialRightSeedMm ?? defaultSeedForSide(volume, "right"));
		setLeftSeed(initialLeftSeedMm ?? defaultSeedForSide(volume, "left"));
	}, [volumeId]);

	const fovReport = useMemo(() => (volume ? evaluateCbctFov(volume) : null), [volume]);

	const rightResult = useMemo<TmjCondyleAnalysisResult>(() => {
		if (!volume || !hasValidVolume) {
			return { ok: false, code: "INVALID_VOLUME", reasonRu: "Объём КТ не загружен." };
		}
		return analyzeTmjCondyle({
			volume,
			seedMm: rightSeed,
			side: "right",
			allowUnilateralFov: true,
			boneThresholdHu,
		});
	}, [volume, hasValidVolume, rightSeed, boneThresholdHu]);

	const leftResult = useMemo<TmjCondyleAnalysisResult>(() => {
		if (!volume || !hasValidVolume) {
			return { ok: false, code: "INVALID_VOLUME", reasonRu: "Объём КТ не загружен." };
		}
		return analyzeTmjCondyle({
			volume,
			seedMm: leftSeed,
			side: "left",
			allowUnilateralFov: true,
			boneThresholdHu,
		});
	}, [volume, hasValidVolume, leftSeed, boneThresholdHu]);

	const asymmetry = useMemo(() => {
		if (rightResult.ok && leftResult.ok) {
			return computeTmjBilateralAsymmetry(leftResult, rightResult);
		}
		return null;
	}, [leftResult, rightResult]);

	if (!volume || !hasValidVolume) {
		return (
			<div
				className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[var(--paper)]"
				data-testid="cbct-workspace-tmj-empty"
			>
				<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">Нет загруженного объёма КЛКТ</h3>
				<p className="m-0 mt-1 text-xs text-[var(--ink-muted)] max-w-sm">
					Загрузите исследование, чтобы открыть сагиттальные и корональные срезы правого и левого ВНЧС.
				</p>
			</div>
		);
	}

	const bounds = getVolumeBoundsMm(volume);
	const activeSeed = activeSide === "right" ? rightSeed : leftSeed;
	const setActiveSeed = activeSide === "right" ? setRightSeed : setLeftSeed;

	return (
		<div
			className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 w-full h-full bg-[var(--paper)] overflow-hidden"
			data-testid="cbct-workspace-tmj-root"
		>
			<div className="flex-1 flex flex-col min-h-0 min-w-0 p-2 gap-2 overflow-y-auto">
				{fovReport?.modules.tmj.isSmallFov && fovReport.modules.tmj.warningRu && (
					<div
						role="status"
						data-testid="cbct-tmj-fov-warning"
						className="flex items-center gap-2 rounded-lg border border-[var(--warn-fg,#b45309)]/30 bg-[var(--warn-bg)] px-3 py-1.5 text-xs text-[var(--ink)] shrink-0"
					>
						<AlertCircle className="w-4 h-4 text-[var(--warn-fg,#b45309)] shrink-0" />
						<span>{fovReport.modules.tmj.warningRu} Просмотр срезов остаётся доступен.</span>
					</div>
				)}

				<div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-2 min-h-[340px]">
					<TmjSliceCanvas
						volume={volume}
						plane="sagittal"
						seedMm={rightSeed}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						label="Правый ВНЧС · Сагиттальный"
						testId="cbct-tmj-viewport-right-sagittal"
						onPickPoint={(pt) => {
							setActiveSide("right");
							setRightSeed(pt);
						}}
					/>
					<TmjSliceCanvas
						volume={volume}
						plane="coronal"
						seedMm={rightSeed}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						label="Правый ВНЧС · Корональный"
						testId="cbct-tmj-viewport-right-coronal"
						onPickPoint={(pt) => {
							setActiveSide("right");
							setRightSeed(pt);
						}}
					/>
					<TmjSliceCanvas
						volume={volume}
						plane="sagittal"
						seedMm={leftSeed}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						label="Левый ВНЧС · Сагиттальный"
						testId="cbct-tmj-viewport-left-sagittal"
						onPickPoint={(pt) => {
							setActiveSide("left");
							setLeftSeed(pt);
						}}
					/>
					<TmjSliceCanvas
						volume={volume}
						plane="coronal"
						seedMm={leftSeed}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						label="Левый ВНЧС · Корональный"
						testId="cbct-tmj-viewport-left-coronal"
						onPickPoint={(pt) => {
							setActiveSide("left");
							setLeftSeed(pt);
						}}
					/>
				</div>
			</div>

			<aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--line)] bg-[var(--paper-strong)] p-3 overflow-y-auto flex flex-col gap-3">
				<div className="flex items-center justify-between gap-2">
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">Анализ ВНЧС</h3>
						{patientDisplayName && (
							<p className="m-0 text-[11px] text-[var(--ink-muted)] truncate">{patientDisplayName}</p>
						)}
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							setRightSeed(defaultSeedForSide(volume, "right"));
							setLeftSeed(defaultSeedForSide(volume, "left"));
						}}
						title="Вернуть точки головок суставов в исходные позиции"
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						Сброс
					</DenteButton>
				</div>

				<p className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug">
					Щёлкните по центру головки мыщелка на срезе или уточните координаты ниже.
				</p>

				<div className="grid grid-cols-2 gap-1 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-pressed={activeSide === "right"}
						onClick={() => setActiveSide("right")}
						data-testid="cbct-tmj-select-right"
						className={`h-7 min-h-0 rounded-lg text-xs border ${
							activeSide === "right"
								? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/50 font-semibold"
								: "[&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)]"
						}`}
					>
						Правый
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-pressed={activeSide === "left"}
						onClick={() => setActiveSide("left")}
						data-testid="cbct-tmj-select-left"
						className={`h-7 min-h-0 rounded-lg text-xs border ${
							activeSide === "left"
								? "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/50 font-semibold"
								: "[&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)]"
						}`}
					>
						Левый
					</DenteButton>
				</div>

				<div className="flex flex-col gap-2">
					<DenteSlider
						label="Позиция X (мм)"
						min={bounds.minX}
						max={Math.max(bounds.minX + 0.1, bounds.maxX)}
						step={0.5}
						value={activeSeed.x}
						formatValue={(v) => v.toFixed(1).replace(".", ",")}
						onChange={(x) => setActiveSeed({ ...activeSeed, x })}
						testId="cbct-tmj-slider-x"
					/>
					<DenteSlider
						label="Позиция Y (мм)"
						min={bounds.minY}
						max={Math.max(bounds.minY + 0.1, bounds.maxY)}
						step={0.5}
						value={activeSeed.y}
						formatValue={(v) => v.toFixed(1).replace(".", ",")}
						onChange={(y) => setActiveSeed({ ...activeSeed, y })}
						testId="cbct-tmj-slider-y"
					/>
					<DenteSlider
						label="Позиция Z (мм)"
						min={bounds.minZ}
						max={Math.max(bounds.minZ + 0.1, bounds.maxZ)}
						step={0.5}
						value={activeSeed.z}
						formatValue={(v) => v.toFixed(1).replace(".", ",")}
						onChange={(z) => setActiveSeed({ ...activeSeed, z })}
						testId="cbct-tmj-slider-z"
					/>
				</div>

				<TmjJointCard sideLabel="Правый мыщелок" sideKey="right" result={rightResult} seedMm={rightSeed} />
				<TmjJointCard sideLabel="Левый мыщелок" sideKey="left" result={leftResult} seedMm={leftSeed} />

				{asymmetry ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col gap-1.5"
						data-testid="cbct-tmj-asymmetry-card"
					>
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">Симметрия сторон</span>
							<DenteBadge tone={asymmetry.isSymmetric === false ? "warning" : "success"}>
								{asymmetry.isSymmetric === false
									? "Асимметрия"
									: asymmetry.isSymmetric === true
										? "Симметрия"
										: "Нет пары"}
							</DenteBadge>
						</div>
						<p className="m-0 text-[11px] text-[var(--ink-2)]">{asymmetry.summaryRu}</p>
						<div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums text-[var(--ink)] pt-1 border-t border-[var(--line)]">
							<span>П: {fmtMm(asymmetry.ajsAbsDiffMm)}</span>
							<span>В: {fmtMm(asymmetry.sjsAbsDiffMm)}</span>
							<span>З: {fmtMm(asymmetry.pjsAbsDiffMm)}</span>
						</div>
					</div>
				) : (
					<p className="m-0 text-[11px] text-[var(--ink-muted)]" data-testid="cbct-tmj-asymmetry-pending">
						Сравнение асимметрии появится, когда обе головки мыщелков будут выделены в костной ткани.
					</p>
				)}
			</aside>
		</div>
	);
};
