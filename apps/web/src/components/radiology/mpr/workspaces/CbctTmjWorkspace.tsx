/**
 * CbctTmjWorkspace.tsx — Клиническое рабочее пространство ВНЧС (Oraxis CT 0.4.9 + 0.4.12).
 *
 * Верхний ряд: 2 аксиальных окна мыщелков с 9 косыми секущими линиями (1..9, лат..мед.),
 * ручкой поворота угла оси и контролем высоты.
 * Нижний ряд: переключатель «9+9 срезов» (толщина по умолчанию 0,00 мм, шаг 2,00 мм,
 * свитчер «сагитт. | корон.») ↔ «3 ракурса» (2×3: «Сбоку | Спереди | Сзади» сразу для П и Л).
 *
 * Переиспользует:
 * - `analyzeTmjCondyle`, `computeTmjBilateralAsymmetry`, `autoDetectTmjCondyles` из `../cbctTmjCondyleMath`
 * - `evaluateCbctFov` из `../cbctFovAwareness`
 * - `DenteBadge`, `DenteButton`, `DenteSegmented`, `DenteSlider` из `../../../ui`
 *
 * Без выдуманных чисел: при ошибке сегментации или малом поле показывает честную причину без блокировки просмотра.
 */

import React, { useMemo, useRef, useState, useEffect } from "react";
import { AlertCircle, RotateCcw, Search } from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { evaluateCbctFov } from "../cbctFovAwareness";
import {
	TMJ_OBLIQUE_DEFAULTS,
	analyzeTmjCondyle,
	autoDetectTmjCondyles,
	computeTmjBilateralAsymmetry,
	type TmjCondyleAnalysisResult,
	type TmjJointSpaceMeasurement,
	type TmjObliqueSliceMode,
	type TmjSide,
} from "../cbctTmjCondyleMath";
import {
	DenteBadge,
	DenteButton,
	DenteSegmented,
	DenteSlider,
	type DenteBadgeTone,
	type DenteSegmentedOption,
} from "../../../ui";
import { TmjAxialGuideCard } from "./tmj/TmjAxialGuideCard";
import { TmjObliqueGrid } from "./tmj/TmjObliqueGrid";

export type TmjBottomViewMode = "slices9" | "three_views";

export interface CbctTmjWorkspaceProps {
	readonly volume: CbctVoxelVolume | null;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly patientDisplayName?: string | undefined;
	readonly initialRightSeedMm?: Point3D | null | undefined;
	readonly initialLeftSeedMm?: Point3D | null | undefined;
	readonly initialRightYawDeg?: number | undefined;
	readonly initialLeftYawDeg?: number | undefined;
	readonly initialBottomViewMode?: TmjBottomViewMode | undefined;
	readonly initialSliceMode?: TmjObliqueSliceMode | undefined;
	readonly initialSliceStepMm?: number | undefined;
	readonly initialSliceThicknessMm?: number | undefined;
	readonly boneThresholdHu?: number | undefined;
}

const BOTTOM_VIEW_OPTIONS: readonly DenteSegmentedOption<TmjBottomViewMode>[] = [
	{ value: "slices9", label: "9+9 срезов", testId: "cbct-tmj-mode-slices9" },
	{ value: "three_views", label: "3 ракурса", testId: "cbct-tmj-mode-three-views" },
];

const SLICE_MODE_OPTIONS: readonly DenteSegmentedOption<TmjObliqueSliceMode>[] = [
	{ value: "sagittal", label: "Сагитт.", testId: "cbct-tmj-slice-mode-sagittal" },
	{ value: "coronal", label: "Корон.", testId: "cbct-tmj-slice-mode-coronal" },
];

const SIDE_OPTIONS: readonly DenteSegmentedOption<TmjSide>[] = [
	{ value: "right", label: "Правый", testId: "cbct-tmj-select-right" },
	{ value: "left", label: "Левый", testId: "cbct-tmj-select-left" },
];

function fmtMm(value: number | null | undefined, digits = 2): string {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value.toFixed(digits).replace(".", ",")} мм`;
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
	initialRightYawDeg = 0,
	initialLeftYawDeg = 0,
	initialBottomViewMode = "slices9",
	initialSliceMode = "sagittal",
	initialSliceStepMm = TMJ_OBLIQUE_DEFAULTS.sliceStepMm,
	initialSliceThicknessMm = TMJ_OBLIQUE_DEFAULTS.sliceThicknessMm,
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
	const detectAbortRef = useRef<AbortController | null>(null);

	const [rightSeed, setRightSeed] = useState<Point3D>(() =>
		initialRightSeedMm ?? (volume ? defaultSeedForSide(volume, "right") : { x: 0, y: 0, z: 0 }),
	);
	const [leftSeed, setLeftSeed] = useState<Point3D>(() =>
		initialLeftSeedMm ?? (volume ? defaultSeedForSide(volume, "left") : { x: 0, y: 0, z: 0 }),
	);
	const [rightYawDeg, setRightYawDeg] = useState<number>(initialRightYawDeg);
	const [leftYawDeg, setLeftYawDeg] = useState<number>(initialLeftYawDeg);
	const [rightMirrored, setRightMirrored] = useState<boolean>(false);
	const [leftMirrored, setLeftMirrored] = useState<boolean>(false);
	const [rightSliceIndex, setRightSliceIndex] = useState<number>(4);
	const [leftSliceIndex, setLeftSliceIndex] = useState<number>(4);
	const [activeSide, setActiveSide] = useState<TmjSide>("right");
	const [bottomViewMode, setBottomViewMode] = useState<TmjBottomViewMode>(initialBottomViewMode);
	const [sliceMode, setSliceMode] = useState<TmjObliqueSliceMode>(initialSliceMode);
	const [sliceStepMm, setSliceStepMm] = useState<number>(initialSliceStepMm);
	const [sliceThicknessMm, setSliceThicknessMm] = useState<number>(initialSliceThicknessMm);
	const [detectMessage, setDetectMessage] = useState<string | null>(null);

	useEffect(() => {
		if (!volume) return;
		setRightSeed(initialRightSeedMm ?? defaultSeedForSide(volume, "right"));
		setLeftSeed(initialLeftSeedMm ?? defaultSeedForSide(volume, "left"));
		setRightYawDeg(initialRightYawDeg);
		setLeftYawDeg(initialLeftYawDeg);
		setRightMirrored(false);
		setLeftMirrored(false);
		setDetectMessage(null);
	}, [volumeId]);

	useEffect(() => {
		return () => {
			detectAbortRef.current?.abort();
		};
	}, []);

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

	const handleAutoDetect = () => {
		if (!volume || !hasValidVolume) return;
		detectAbortRef.current?.abort();
		const controller = new AbortController();
		detectAbortRef.current = controller;

		const res = autoDetectTmjCondyles(volume, {
			allowUnilateralFov: true,
			boneThresholdHu,
			signal: controller.signal,
		});
		if (!res.ok) {
			setDetectMessage(res.reasonRu);
			return;
		}
		if (res.right) {
			setRightSeed(res.right.centerMm);
			setRightYawDeg(res.right.axisYawDeg);
			setRightMirrored(res.right.isMirrored);
		}
		if (res.left) {
			setLeftSeed(res.left.centerMm);
			setLeftYawDeg(res.left.axisYawDeg);
			setLeftMirrored(res.left.isMirrored);
		}
		setRightSliceIndex(4);
		setLeftSliceIndex(4);
		setDetectMessage(res.detectionMessageRu);
	};

	if (!volume || !hasValidVolume) {
		return (
			<div
				className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[var(--paper)]"
				data-testid="cbct-workspace-tmj-empty"
			>
				<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">Нет загруженного объёма КЛКТ</h3>
				<p className="m-0 mt-1 text-xs text-[var(--ink-muted)] max-w-sm">
					Загрузите исследование, чтобы открыть косые срезы и три ракурса правого и левого ВНЧС.
				</p>
			</div>
		);
	}

	const bounds = getVolumeBoundsMm(volume);
	const activeSeed = activeSide === "right" ? rightSeed : leftSeed;
	const setActiveSeed = activeSide === "right" ? setRightSeed : setLeftSeed;
	const activeYaw = activeSide === "right" ? rightYawDeg : leftYawDeg;
	const setActiveYaw = activeSide === "right" ? setRightYawDeg : setLeftYawDeg;

	return (
		<div
			className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 w-full h-full bg-[var(--paper)] overflow-x-clip overflow-y-hidden"
			data-testid="cbct-workspace-tmj-root"
		>
			<div className="flex-1 flex flex-col min-h-0 min-w-0 p-2 gap-2.5 overflow-y-auto overflow-x-clip">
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

				{/* Top row: bilateral axial condyle guides with 9 yellow oblique cutting lines (1..9) */}
				<div className="grid grid-cols-1 md:grid-cols-2 gap-2 min-w-0 shrink-0">
					<TmjAxialGuideCard
						volume={volume}
						side="right"
						seedMm={rightSeed}
						axisYawDeg={rightYawDeg}
						sliceStepMm={sliceStepMm}
						activeSliceIndex={rightSliceIndex}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						isMirrored={rightMirrored}
						minZMm={bounds.minZ}
						maxZMm={bounds.maxZ}
						onFocusSide={() => setActiveSide("right")}
						onPickPoint={(pt) => {
							setRightMirrored(false);
							setRightSeed(pt);
						}}
						onChangeYawDeg={setRightYawDeg}
						onSelectSliceIndex={setRightSliceIndex}
					/>
					<TmjAxialGuideCard
						volume={volume}
						side="left"
						seedMm={leftSeed}
						axisYawDeg={leftYawDeg}
						sliceStepMm={sliceStepMm}
						activeSliceIndex={leftSliceIndex}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						isMirrored={leftMirrored}
						minZMm={bounds.minZ}
						maxZMm={bounds.maxZ}
						onFocusSide={() => setActiveSide("left")}
						onPickPoint={(pt) => {
							setLeftMirrored(false);
							setLeftSeed(pt);
						}}
						onChangeYawDeg={setLeftYawDeg}
						onSelectSliceIndex={setLeftSliceIndex}
					/>
				</div>

				{/* Compact view switcher bar between axial guides and oblique views */}
				<div className="flex flex-wrap items-center justify-between gap-2 px-0.5 shrink-0">
					<DenteSegmented<TmjBottomViewMode>
						options={BOTTOM_VIEW_OPTIONS}
						value={bottomViewMode}
						onChange={setBottomViewMode}
						size="sm"
						ariaLabel="Режим просмотра ВНЧС"
					/>
					{bottomViewMode === "slices9" ? (
						<DenteSegmented<TmjObliqueSliceMode>
							options={SLICE_MODE_OPTIONS}
							value={sliceMode}
							onChange={setSliceMode}
							size="sm"
							ariaLabel="Плоскость серии срезов ВНЧС"
						/>
					) : (
						<span className="text-[11px] text-[var(--ink-muted)]">
							Одновременно для обоих суставов: сбоку, спереди и сзади
						</span>
					)}
				</div>

				{/* Bottom row: 9+9 razor-sharp oblique slices OR 2×3 bilateral 3-view projections */}
				<TmjObliqueGrid
					volume={volume}
					bottomViewMode={bottomViewMode}
					sliceMode={sliceMode}
					sliceStepMm={sliceStepMm}
					sliceThicknessMm={sliceThicknessMm}
					rightSeedMm={rightSeed}
					leftSeedMm={leftSeed}
					rightYawDeg={rightYawDeg}
					leftYawDeg={leftYawDeg}
					rightActiveSliceIndex={rightSliceIndex}
					leftActiveSliceIndex={leftSliceIndex}
					rightResult={rightResult}
					leftResult={leftResult}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					onPickRightPoint={(pt) => {
						setActiveSide("right");
						setRightMirrored(false);
						setRightSeed(pt);
					}}
					onPickLeftPoint={(pt) => {
						setActiveSide("left");
						setLeftMirrored(false);
						setLeftSeed(pt);
					}}
					onSelectRightSliceIndex={setRightSliceIndex}
					onSelectLeftSliceIndex={setLeftSliceIndex}
				/>
			</div>

			<aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--line)] bg-[var(--paper-strong)] p-3 overflow-y-auto overflow-x-clip flex flex-col gap-3">
				<div className="flex items-center justify-between gap-2">
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">Суставы ВНЧС</h3>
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
							setRightYawDeg(0);
							setLeftYawDeg(0);
							setRightMirrored(false);
							setLeftMirrored(false);
							setSliceStepMm(TMJ_OBLIQUE_DEFAULTS.sliceStepMm);
							setSliceThicknessMm(TMJ_OBLIQUE_DEFAULTS.sliceThicknessMm);
							setDetectMessage(null);
						}}
						title="Вернуть точки и углы суставов в исходные значения"
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						Сброс
					</DenteButton>
				</div>

				{/* Single Primary CTA on the entire TMJ workspace */}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					fullWidth
					data-testid="cbct-tmj-autodetect-btn"
					onClick={handleAutoDetect}
					leftIcon={<Search className="w-4 h-4" />}
				>
					Найти суставы автоматически
				</DenteButton>

				{detectMessage ? (
					<p
						className="m-0 text-[11px] leading-snug rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-2 text-[var(--ink-2)]"
						data-testid="cbct-tmj-detect-status"
					>
						{detectMessage}
					</p>
				) : (
					<p className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug">
						Перетащите кольцо на аксиальном срезе для поворота линий или щёлкните по центру головки мыщелка.
					</p>
				)}

				<div className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5">
					<DenteSlider
						label="Шаг срезов (мм)"
						min={0.5}
						max={5.0}
						step={0.25}
						value={sliceStepMm}
						formatValue={(v) => `${v.toFixed(2).replace(".", ",")} мм`}
						onChange={setSliceStepMm}
						testId="cbct-tmj-slider-step"
					/>
					<DenteSlider
						label="Толщина среза (мм)"
						min={0.0}
						max={5.0}
						step={0.25}
						value={sliceThicknessMm}
						formatValue={(v) => `${v.toFixed(2).replace(".", ",")} мм`}
						onChange={setSliceThicknessMm}
						testId="cbct-tmj-slider-thickness"
					/>
				</div>

				<DenteSegmented<TmjSide>
					options={SIDE_OPTIONS}
					value={activeSide}
					onChange={setActiveSide}
					fullWidth
					size="sm"
					ariaLabel="Активная сторона ВНЧС"
				/>

				<div className="flex flex-col gap-2">
					<DenteSlider
						label="Угол оси (°)"
						min={TMJ_OBLIQUE_DEFAULTS.minYawDeg}
						max={TMJ_OBLIQUE_DEFAULTS.maxYawDeg}
						step={1}
						value={activeYaw}
						formatValue={(v) => `${v.toFixed(0)}°`}
						onChange={setActiveYaw}
						testId="cbct-tmj-slider-yaw"
					/>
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
