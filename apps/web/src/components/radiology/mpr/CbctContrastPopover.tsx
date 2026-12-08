import { Sliders } from "lucide-react";
import React from "react";
import {
	CLINICAL_RADIOLOGY_PRESETS,
	type SlabProjectionMode,
} from "../cbctMprMath";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";

export interface CbctContrastPopoverProps {
	readonly isOpen?: boolean | undefined;
	readonly activePresetId?: string | undefined;
	readonly onSelectClinicalPreset?: ((presetId: string) => void) | undefined;
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;
	readonly windowWidth: number;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly windowLevel: number;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly slabThicknessMm: number;
	readonly onChangeSlabThicknessMm?: ((th: number) => void) | undefined;
	readonly slabMode: SlabProjectionMode;
	readonly onChangeSlabMode?: ((mode: SlabProjectionMode) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((th: number) => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
}

export const CbctContrastPopover: React.FC<CbctContrastPopoverProps> = ({
	isOpen = true,
	activePresetId,
	onSelectClinicalPreset,
	onSelectPreset,
	windowWidth,
	onChangeWindowWidth,
	windowLevel,
	onChangeWindowLevel,
	slabThicknessMm,
	onChangeSlabThicknessMm,
	slabMode,
	onChangeSlabMode,
	panoThicknessMm = 1.0,
	onChangePanoThicknessMm,
	isUnsharpActive: _isUnsharpActive,
	onToggleUnsharp: _onToggleUnsharp,
}) => {
	if (!isOpen) return null;
	const handleSelectPreset = onSelectPreset ?? onSelectClinicalPreset;

	return (
		<div
			className="absolute right-0 top-full mt-1.5 w-[calc(100vw-24px)] sm:w-80 max-w-[340px] max-h-[calc(100vh-80px)] overflow-y-auto bg-[var(--paper-strong)] border border-[var(--line)] rounded-lg shadow-2xl p-2.5 z-50 flex flex-col gap-2.5 text-[var(--text)]"
			data-testid="cbct-contrast-controls-popover"
		>
			<div className="flex items-center justify-between text-xs font-bold text-[var(--primary)] border-b border-[var(--line)] pb-1.5">
				<span className="flex items-center gap-1.5">
					<Sliders className="w-3.5 h-3.5 text-[var(--primary)]" />
					Настройка КЛКТ (W/L)
				</span>
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							const url = new URL(window.location.href);
							url.searchParams.set("cbct", "tuner");
							window.history.pushState({}, "", url.toString());
							useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
						}}
						className="h-auto px-1.5 py-0.5 text-[10px] text-[var(--primary)] font-semibold underline"
						title="Открыть интерактивный тюнер КЛКТ"
						data-testid="cbct-header-tuner-btn"
					>
						Тюнер
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							onSelectClinicalPreset?.("standard");
							onChangeWindowWidth?.(4025);
							onChangeWindowLevel?.(525);
							onChangeSlabThicknessMm?.(1.0);
							onChangeSlabMode?.("single");
							onChangePanoThicknessMm?.(1.0);
						}}
						className="h-auto px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--primary)] underline"
						title="Сбросить на базовые значения (W:4025, L:525, 1.0 мм)"
					>
						Сброс (4025/525)
					</DenteButton>
				</div>
			</div>

			{/* Клинические базовые пресеты */}
			<div className="flex flex-col gap-1">
				<span className="text-[10px] font-semibold text-[var(--text-muted)]">
					Клинические пресеты
				</span>
				<div className="grid grid-cols-2 gap-1.5">
					{CLINICAL_RADIOLOGY_PRESETS.map((pr) => {
						const isSelected =
							activePresetId === pr.id ||
							(Math.abs(windowWidth - pr.windowWidth) <= 50 &&
								Math.abs(windowLevel - pr.windowLevel) <= 30);
						const modeRu = pr.slabMode === "single" ? "Тонкий" : pr.slabMode === "average" ? "Мягкий" : "MIP";
						return (
							<DenteButton
								key={pr.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									onSelectClinicalPreset?.(pr.id);
									onChangeWindowWidth?.(pr.windowWidth);
									onChangeWindowLevel?.(pr.windowLevel);
									onChangeSlabThicknessMm?.(pr.slabThicknessMm);
									onChangeSlabMode?.(pr.slabMode);
									onChangePanoThicknessMm?.(pr.panoThicknessMm);
								}}
								className={`h-auto px-2 py-1.5 rounded text-xs font-medium flex-col items-start text-left border whitespace-normal ${
									isSelected
										? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/50 shadow-xs font-semibold"
										: "bg-[var(--paper-soft)] text-[var(--text)] border-[var(--line)] hover:bg-[var(--paper)]"
								}`}
								title={pr.descriptionRu}
								data-testid={pr.testId}
							>
								<div className="leading-tight">{pr.label}</div>
								<div className="text-[10px] font-mono text-[var(--text-muted)]">
									{pr.slabThicknessMm} мм • {modeRu}
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Толщина среза (MPR / Slab) */}
			{onChangeSlabThicknessMm && (
				<div className="flex flex-col gap-1">
					<div className="flex justify-between items-center text-[10px] font-semibold text-[var(--text-muted)]">
						<span>Толщина среза (MPR / Slab)</span>
						<span className="font-mono text-[var(--primary)]">
							{slabThicknessMm} мм
						</span>
					</div>
					<div className="flex flex-wrap gap-1">
						{[1.0, 2.0, 3.0, 5.0, 10.0].map((th) => {
							const isCur = Math.abs(slabThicknessMm - th) < 0.1;
							return (
								<DenteButton
									key={th}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onChangeSlabThicknessMm(th)}
									className={`h-7 min-h-0 py-0.5 px-2 rounded text-center text-xs font-medium font-mono border shrink-0 ${
										isCur
											? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/50 shadow-xs font-semibold"
											: "bg-[var(--paper-soft)] text-[var(--text-muted)] border-[var(--line)] hover:text-[var(--text)]"
									}`}
									data-testid={`cbct-header-slab-thickness-${th}`}
									title={`Толщина среза ${th} мм`}
								>
									{th} мм
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{/* Слой ОПТГ панорамы */}
			{onChangePanoThicknessMm && (
				<div className="flex flex-col gap-1">
					<div className="flex justify-between items-center text-[10px] font-semibold text-[var(--text-muted)]">
						<span>Слой ОПТГ (Focal Trough)</span>
						<span className="font-mono text-[var(--primary)]">
							{(panoThicknessMm ?? 1.0).toFixed(1)} мм
						</span>
					</div>
					<input
						type="range"
						aria-label="Слой ОПТГ (1.0-16.0 мм)"
						min={1.0}
						max={16.0}
						step={0.5}
						value={panoThicknessMm ?? 1.0}
						onChange={(e) => onChangePanoThicknessMm(Number(e.target.value))}
						className="w-full h-1.5 bg-[var(--line)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
						data-testid="cbct-header-slider-pano-thickness"
					/>
					<div className="flex justify-between text-[9px] text-[var(--text-muted)] font-mono">
						<span>1.0 мм (тонкий)</span>
						<span>8.0 мм</span>
						<span>16.0 мм (широкий)</span>
					</div>
				</div>
			)}

			{/* Режим рендеринга среза */}
			{onChangeSlabMode && (
				<div className="flex flex-col gap-1">
					<span className="text-[10px] font-semibold text-[var(--text-muted)]">
						Режим рендеринга среза
					</span>
					<div className="flex flex-wrap gap-1.5">
						{[
							{
								id: "single",
								label: "Тонкий",
								title: "Одиночный тонкий чистый срез без наслоений",
							},
							{
								id: "average",
								label: "Интеграл",
								title: "Рентгеновский интеграл плотностей (Average IP)",
							},
							{
								id: "mip",
								label: "MIP",
								title:
									"Максимальная интенсивность (только для костных ориентиров)",
							},
						].map((m) => {
							const isCur = slabMode === m.id;
							return (
								<DenteButton
									key={m.id}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onChangeSlabMode(m.id as SlabProjectionMode)}
									className={`flex-1 h-7 min-h-0 py-1 px-2 rounded text-center text-xs font-medium border shrink-0 ${
										isCur
											? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/50 shadow-xs font-semibold"
											: "bg-[var(--paper-soft)] text-[var(--text-muted)] border-[var(--line)] hover:text-[var(--text)]"
									}`}
									title={m.title}
									data-testid={`cbct-header-slab-mode-${m.id}`}
								>
									{m.label}
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}

			{/* Слайдеры Window Width / Window Level */}
			<div className="flex flex-col gap-2 pt-1 border-t border-[var(--line)]">
				<div className="flex flex-col gap-0.5">
					<div className="flex justify-between text-xs">
						<span className="text-[var(--ink-muted)]">Контраст (ширина окна W):</span>
						<span className="font-mono font-semibold text-[var(--ink)]">
							{windowWidth} HU
						</span>
					</div>
					<input
						type="range"
						min={400}
						max={6000}
						step={50}
						value={windowWidth}
						onChange={(e) => onChangeWindowWidth?.(Number(e.target.value))}
						className="w-full h-1.5 bg-[var(--line)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
						data-testid="cbct-header-slider-ww"
					/>
					<div className="flex justify-between text-[9px] text-[var(--ink-muted)] font-mono">
						<span>Контрастный (400)</span>
						<span>Широкий (6000)</span>
					</div>
				</div>

				<div className="flex flex-col gap-0.5">
					<div className="flex justify-between text-xs">
						<span className="text-[var(--ink-muted)]">Яркость (уровень окна L):</span>
						<span className="font-mono font-semibold text-[var(--primary)]">
							{windowLevel} HU
						</span>
					</div>
					<input
						type="range"
						min={-200}
						max={1500}
						step={25}
						value={windowLevel}
						onChange={(e) => onChangeWindowLevel?.(Number(e.target.value))}
						className="w-full h-1.5 bg-[var(--line)] rounded-lg appearance-none cursor-pointer accent-[var(--primary)]"
						data-testid="cbct-header-slider-wl"
					/>
					<div className="flex justify-between text-[9px] text-[var(--ink-muted)] font-mono">
						<span>Темный (-200)</span>
						<span>Светлый (+1500)</span>
					</div>
				</div>
			</div>
		</div>
	);
};
