import React from "react";
import {
	Sliders,
	RotateCcw,
	Undo2,
	Redo2,
	Compass,
	CheckCircle2,
	AlertTriangle,
	Plus,
	AlignCenter,
	Sparkles,
} from "lucide-react";
import { DenteButton, DenteSegmented } from "../../../../../ui";
import {
	MUA_ANGULATION_OPTIONS_DEG,
	type ImplantPositionCriticReport,
	type ImplantSafetyHaloResult,
	type ImplantViewFocusMode,
	type MuaAngulationDeg,
	type PlannedImplant3D,
} from "@dental/shared/radiology";

export interface ImplantPoseControlsProps {
	readonly currentXOffsetMm: number;
	readonly currentDepthMm: number;
	readonly currentAngulationDeg: number;
	readonly handleUpdateXOffset: (val: number) => void;
	readonly handleUpdateDepth: (val: number) => void;
	readonly handleUpdateAngulation: (val: number) => void;
	readonly handleResetPose: () => void;
	readonly mesioDistalDeg?: number | undefined;
	readonly onChangeMesioDistalDeg?: ((deg: number) => void) | undefined;
	readonly abutmentAngleDeg?: MuaAngulationDeg | undefined;
	readonly onChangeAbutmentAngleDeg?: ((deg: MuaAngulationDeg) => void) | undefined;
	readonly showVirtualCrown?: boolean | undefined;
	readonly onToggleVirtualCrown?: (() => void) | undefined;
	readonly implantViewFocusMode?: ImplantViewFocusMode | undefined;
	readonly onToggleImplantCentricLock?: (() => void) | undefined;
	readonly radialSpinDeg?: number | undefined;
	readonly onChangeRadialSpinDeg?: ((deg: number) => void) | undefined;
	readonly plannedImplants?: readonly PlannedImplant3D[] | undefined;
	readonly activeImplantId?: string | null | undefined;
	readonly onAddPlannedImplant?: (() => void) | undefined;
	readonly onSelectPlannedImplant?: ((id: string) => void) | undefined;
	readonly onAlignImplantsParallel?: (() => void) | undefined;
	readonly canUndo?: boolean | undefined;
	readonly canRedo?: boolean | undefined;
	readonly onUndo?: (() => void) | undefined;
	readonly onRedo?: (() => void) | undefined;
	readonly safetyHalo?: ImplantSafetyHaloResult | undefined;
	readonly positionCriticReport?: ImplantPositionCriticReport | null | undefined;
	readonly onRunPositionCritic?: (() => void) | undefined;
	readonly onApplyGhostCorrection?: (() => void) | undefined;
}

export const ImplantPoseControls: React.FC<ImplantPoseControlsProps> = ({
	currentXOffsetMm,
	currentDepthMm,
	currentAngulationDeg,
	handleUpdateXOffset,
	handleUpdateDepth,
	handleUpdateAngulation,
	handleResetPose,
	mesioDistalDeg = 0,
	onChangeMesioDistalDeg,
	abutmentAngleDeg = 0,
	onChangeAbutmentAngleDeg,
	showVirtualCrown = true,
	onToggleVirtualCrown,
	implantViewFocusMode = "arch_normal",
	onToggleImplantCentricLock,
	radialSpinDeg = 0,
	onChangeRadialSpinDeg,
	plannedImplants = [],
	activeImplantId,
	onAddPlannedImplant,
	onSelectPlannedImplant,
	onAlignImplantsParallel,
	canUndo = false,
	canRedo = false,
	onUndo,
	onRedo,
	safetyHalo,
	positionCriticReport,
	onRunPositionCritic,
	onApplyGhostCorrection,
}) => {
	return (
		<div
			className="p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1.5"
			data-testid="cbct-implant-positioning-panel"
		>
			{/* Top row: Title + Undo/Redo + Reset */}
			<div className="flex items-center justify-between gap-2 text-xs">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Sliders className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					<span>Позиция и ось имплантата</span>
				</span>
				<div className="flex items-center gap-1">
					{onUndo && (
						<DenteButton
							variant="ghost"
							size="sm"
							disabled={!canUndo}
							onClick={onUndo}
							title="Отменить (Ctrl+Z)"
							data-testid="cbct-implant-undo-btn"
							className="h-7 px-1.5"
						>
							<Undo2 className="w-3.5 h-3.5 shrink-0" />
						</DenteButton>
					)}
					{onRedo && (
						<DenteButton
							variant="ghost"
							size="sm"
							disabled={!canRedo}
							onClick={onRedo}
							title="Повторить (Ctrl+Y)"
							data-testid="cbct-implant-redo-btn"
							className="h-7 px-1.5"
						>
							<Redo2 className="w-3.5 h-3.5 shrink-0" />
						</DenteButton>
					)}
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={handleResetPose}
						className="h-7 px-2 text-[11px] gap-1"
						data-testid="cbct-implant-pos-reset-btn"
						title="Сброс в центр гребня"
						leftIcon={<RotateCcw className="w-3 h-3 shrink-0" />}
					>
						<span>Центр</span>
					</DenteButton>
				</div>
			</div>

			{/* 4 Surgical Sliders: Offset X, Depth, Bucco-Lingual ±45°, Mesio-Distal ±45° */}
			<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
				<div className="flex flex-col gap-0.5 bg-[var(--paper)] p-1.5 rounded-lg border border-[var(--line)]">
					<div className="flex items-center justify-between gap-1 text-[var(--ink-muted)]">
						<span>Смещение</span>
						<span className="font-mono font-semibold text-[var(--ink)] shrink-0">
							{currentXOffsetMm > 0 ? `+${currentXOffsetMm.toFixed(1)}` : currentXOffsetMm.toFixed(1)} мм
						</span>
					</div>
					<input
						type="range"
						min="-6.0"
						max="6.0"
						step="0.5"
						value={currentXOffsetMm}
						onChange={(e) => handleUpdateXOffset(Number.parseFloat(e.target.value))}
						className="w-full accent-[var(--primary)] cursor-pointer h-1.5 rounded-lg"
						data-testid="cbct-implant-pos-offset-slider"
					/>
				</div>

				<div className="flex flex-col gap-0.5 bg-[var(--paper)] p-1.5 rounded-lg border border-[var(--line)]">
					<div className="flex items-center justify-between gap-1 text-[var(--ink-muted)]">
						<span>Глубина</span>
						<span className="font-mono font-semibold text-[var(--ink)] shrink-0">{currentDepthMm.toFixed(1)} мм</span>
					</div>
					<input
						type="range"
						min="-2.0"
						max="8.0"
						step="0.5"
						value={currentDepthMm}
						onChange={(e) => handleUpdateDepth(Number.parseFloat(e.target.value))}
						className="w-full accent-[var(--primary)] cursor-pointer h-1.5 rounded-lg"
						data-testid="cbct-implant-pos-depth-slider"
					/>
				</div>

				<div className="flex flex-col gap-0.5 bg-[var(--paper)] p-1.5 rounded-lg border border-[var(--line)]">
					<div className="flex items-center justify-between gap-1 text-[var(--ink-muted)]">
						<span>Вест-яз (°)</span>
						<span className="font-mono font-semibold text-[var(--ink)] shrink-0">
							{currentAngulationDeg > 0 ? `+${currentAngulationDeg}°` : `${currentAngulationDeg}°`}
						</span>
					</div>
					<input
						type="range"
						min="-45"
						max="45"
						step="1"
						value={currentAngulationDeg}
						onChange={(e) => handleUpdateAngulation(Number.parseFloat(e.target.value))}
						className="w-full accent-[var(--primary)] cursor-pointer h-1.5 rounded-lg"
						data-testid="cbct-implant-pos-angulation-slider"
					/>
				</div>

				{onChangeMesioDistalDeg && (
					<div className="flex flex-col gap-0.5 bg-[var(--paper)] p-1.5 rounded-lg border border-[var(--line)]">
						<div className="flex items-center justify-between gap-1 text-[var(--ink-muted)]">
							<span>Мезио-дист (°)</span>
							<span className="font-mono font-semibold text-[var(--ink)] shrink-0">
								{mesioDistalDeg > 0 ? `+${mesioDistalDeg}°` : `${mesioDistalDeg}°`}
							</span>
						</div>
						<input
							type="range"
							min="-45"
							max="45"
							step="1"
							value={mesioDistalDeg}
							onChange={(e) => onChangeMesioDistalDeg(Number.parseFloat(e.target.value))}
							className="w-full accent-[var(--primary)] cursor-pointer h-1.5 rounded-lg"
							data-testid="cbct-implant-pos-md-slider"
						/>
					</div>
				)}
			</div>

			{/* Crown-Down Prosthetic Controls: Multi-Unit Abutment 0/17/30/45° & Virtual Crown */}
			{onChangeAbutmentAngleDeg && (
				<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
					<div className="flex items-center gap-1.5">
						<span className="text-[11px] text-[var(--ink-muted)]">Мультиюнит:</span>
						<DenteSegmented
							size="sm"
							value={String(abutmentAngleDeg)}
							onChange={(v) => {
								const parsed = Number(v);
								if (parsed === 0 || parsed === 17 || parsed === 30 || parsed === 45) {
									onChangeAbutmentAngleDeg(parsed);
								}
							}}
							options={MUA_ANGULATION_OPTIONS_DEG.map((deg) => ({
								value: String(deg),
								label: `${deg}°`,
							}))}
							data-testid="cbct-implant-mua-segmented"
						/>
					</div>
					{onToggleVirtualCrown && (
						<DenteButton
							variant={showVirtualCrown ? "secondary" : "ghost"}
							size="sm"
							onClick={onToggleVirtualCrown}
							data-testid="cbct-implant-crown-toggle-btn"
						>
							{showVirtualCrown ? "Коронка и шахта: вкл" : "Коронка и шахта: выкл"}
						</DenteButton>
					)}
				</div>
			)}

			{/* Implant-Centric 360° Lock + Multi-Implant Array + Biomechanical Check */}
			<div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--line)]">
				<div className="flex flex-wrap items-center gap-1">
					{onToggleImplantCentricLock && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onToggleImplantCentricLock}
							leftIcon={<Compass className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" />}
							className={implantViewFocusMode === "implant_centric_360" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]" : ""}
							data-testid="cbct-implant-centric-lock-btn"
						>
							<span>
								{implantViewFocusMode === "implant_centric_360"
									? "Ось 360° зафиксирована"
									: "Фиксация 360° вокруг оси"}
							</span>
						</DenteButton>
					)}
					{onAddPlannedImplant && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onAddPlannedImplant}
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
							data-testid="cbct-implant-add-multi-btn"
						>
							Добавить ({plannedImplants.length}/12)
						</DenteButton>
					)}
					{onAlignImplantsParallel && plannedImplants.length >= 2 && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onAlignImplantsParallel}
							leftIcon={<AlignCenter className="w-3.5 h-3.5 shrink-0" />}
							data-testid="cbct-implant-align-parallel-btn"
						>
							Выровнять параллельно
						</DenteButton>
					)}
					{onRunPositionCritic && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onRunPositionCritic}
							leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" />}
							data-testid="cbct-implant-check-position-btn"
						>
							Проверить позицию
						</DenteButton>
					)}
				</div>

				{onToggleImplantCentricLock && implantViewFocusMode === "implant_centric_360" && onChangeRadialSpinDeg && (
					<div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
						<span className="text-[11px] text-[var(--ink-muted)] shrink-0">Угол среза:</span>
						<input
							type="range"
							min="0"
							max="359"
							step="5"
							value={radialSpinDeg}
							onChange={(e) => onChangeRadialSpinDeg(Number(e.target.value))}
							className="w-full accent-[var(--primary)] cursor-pointer h-1.5"
							data-testid="cbct-implant-radial-spin-slider"
						/>
						<span className="font-mono text-[11px] text-[var(--ink)] w-9 text-right">{radialSpinDeg}°</span>
					</div>
				)}

				{plannedImplants.length > 0 && onSelectPlannedImplant && (
					<div className="flex flex-wrap gap-1 w-full">
						{plannedImplants.map((imp) => (
							<DenteButton
								key={imp.id}
								variant={imp.id === activeImplantId ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onSelectPlannedImplant(imp.id)}
								className={imp.id === activeImplantId ? "border-[var(--primary)] text-[var(--primary)]" : ""}
							>
								#{imp.toothFdi} ({imp.buccoLingualDeg}°)
							</DenteButton>
						))}
					</div>
				)}
			</div>

			{/* 3D Safety Halo summary & Position Critic advisory card (MINE-10: non-blocking) */}
			{safetyHalo && (
				<div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)] pt-0.5">
					<span>Канал: {safetyHalo.minNerveClearanceMm >= 50 ? "—" : `${safetyHalo.minNerveClearanceMm.toFixed(1)} мм`}</span>
					<span>•</span>
					<span>Корни: {safetyHalo.minNeighborRootClearanceMm >= 50 ? "—" : `${safetyHalo.minNeighborRootClearanceMm.toFixed(1)} мм`}</span>
					<span>•</span>
					<span>Соседний имплантат: {safetyHalo.minAdjacentImplantClearanceMm >= 50 ? "—" : `${safetyHalo.minAdjacentImplantClearanceMm.toFixed(1)} мм`}</span>
				</div>
			)}

			{positionCriticReport && (
				<div
					className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-1.5 text-xs"
					data-testid="cbct-implant-position-critic-card"
				>
					<div className="flex items-center justify-between">
						<span className="font-semibold flex items-center gap-1.5 text-[var(--ink)]">
							{positionCriticReport.status === "optimal" ? (
								<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
							) : (
								<AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
							)}
							<span>Анализ позиции ({positionCriticReport.score0to100}/100)</span>
						</span>
						{positionCriticReport.ghostCorrection && onApplyGhostCorrection && (
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onApplyGhostCorrection}
								data-testid="cbct-implant-apply-ghost-btn"
							>
								Применить поправку
							</DenteButton>
						)}
					</div>
					<ul className="space-y-0.5 text-[11px] text-[var(--ink-muted)] list-disc list-inside">
						{positionCriticReport.findings.map((line, i) => (
							<li key={i}>{line}</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);
};
