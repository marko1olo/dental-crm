import { Sliders } from "lucide-react";
import React from "react";
import {
	CLINICAL_RADIOLOGY_PRESETS,
	type SlabProjectionMode,
} from "../cbctMprMath";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton, DenteCheckbox, DenteSlider } from "../../ui";
import { CbctWlScopeToggle } from "../CbctLeftToolDock";

export interface CbctContrastPopoverProps {
	readonly isOpen?: boolean | undefined;
	readonly activePresetId?: string | undefined;
	readonly onSelectClinicalPreset?: ((presetId: string) => void) | undefined;
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;
	readonly windowWidth: number;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly windowLevel: number;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly windowScope?: "all" | "active" | undefined;
	readonly onChangeWindowScope?: ((scope: "all" | "active") => void) | undefined;
	readonly slabThicknessMm: number;
	readonly onChangeSlabThicknessMm?: ((th: number) => void) | undefined;
	readonly slabMode: SlabProjectionMode;
	readonly onChangeSlabMode?: ((mode: SlabProjectionMode) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((th: number) => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
	readonly gamma?: number | undefined;
	readonly onChangeGamma?: ((g: number) => void) | undefined;
	readonly denoiseAmount?: number | undefined;
	readonly onChangeDenoiseAmount?: ((amount: number) => void) | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly onChangeSharpenAmount?: ((amount: number) => void) | undefined;
	readonly metalArtifactReduction?: boolean | undefined;
	readonly onToggleMetalArtifactReduction?: ((next: boolean) => void) | undefined;
}

export function formatSlabModeLabel(mode: SlabProjectionMode): string {
	switch (mode) {
		case "single":
			return "Тонкий";
		case "average":
			return "Мягкий";
		case "sum":
			return "Сумма";
		case "minip":
			return "Воздушный";
		case "mip":
			return "MIP";
	}
}

const SLAB_MODE_OPTIONS: ReadonlyArray<{
	readonly id: SlabProjectionMode;
	readonly label: string;
	readonly title: string;
}> = [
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
		title: "Максимальная интенсивность (только для костных ориентиров)",
	},
	{
		id: "sum",
		label: "Сумма",
		title: "Рентгеновская суммация плотностей вдоль толстого слоя",
	},
];

export const CbctContrastPopover: React.FC<CbctContrastPopoverProps> = ({
	isOpen = true,
	activePresetId,
	onSelectClinicalPreset,
	onSelectPreset,
	windowWidth,
	onChangeWindowWidth,
	windowLevel,
	onChangeWindowLevel,
	windowScope = "all",
	onChangeWindowScope,
	slabThicknessMm,
	onChangeSlabThicknessMm,
	slabMode,
	onChangeSlabMode,
	panoThicknessMm = 1.0,
	onChangePanoThicknessMm,
	isUnsharpActive: _isUnsharpActive,
	onToggleUnsharp: _onToggleUnsharp,
	gamma = 1.0,
	onChangeGamma,
	denoiseAmount = 0,
	onChangeDenoiseAmount,
	sharpenAmount = 0,
	onChangeSharpenAmount,
	metalArtifactReduction = false,
	onToggleMetalArtifactReduction,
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
					Настройка яркости и контраста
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
							handleSelectPreset?.("standard");
							onChangeWindowWidth?.(4025);
							onChangeWindowLevel?.(525);
							onChangeSlabThicknessMm?.(1.0);
							onChangeSlabMode?.("single");
							onChangePanoThicknessMm?.(1.0);
							onChangeGamma?.(1.0);
							onChangeDenoiseAmount?.(0);
							onChangeSharpenAmount?.(0);
							onToggleMetalArtifactReduction?.(false);
						}}
						className="h-auto px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--primary)] underline"
						title="Сбросить настройки яркости и контраста к стандартным"
					>
						Сбросить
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
						const modeRu = formatSlabModeLabel(pr.slabMode);
						return (
							<DenteButton
								key={pr.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									handleSelectPreset?.(pr.id);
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
						<span>Толщина среза</span>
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

			{/* Слайдер слоя ОПТГ панорамы */}
			{onChangePanoThicknessMm && (
				<DenteSlider
					label="Слой панорамы"
					min={1.0}
					max={25.0}
					step={0.5}
					value={panoThicknessMm ?? 1.0}
					unit="мм"
					formatValue={(val) => val.toFixed(1)}
					onChange={onChangePanoThicknessMm}
					showMinMax
					testId="cbct-header-slider-pano-thickness"
					ariaLabel="Слой ОПТГ (1.0–25.0 мм)"
				/>
			)}

			{/* Режим рендеринга среза */}
			{onChangeSlabMode && (
				<div className="flex flex-col gap-1">
					<span className="text-[10px] font-semibold text-[var(--text-muted)]">
						Режим рендеринга среза
					</span>
					<div className="flex flex-wrap gap-1.5">
						{SLAB_MODE_OPTIONS.map((m) => {
							const isCur = slabMode === m.id;
							return (
								<DenteButton
									key={m.id}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onChangeSlabMode(m.id)}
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
				{onChangeWindowScope && (
					<CbctWlScopeToggle
						windowScope={windowScope}
						onChangeWindowScope={onChangeWindowScope}
					/>
				)}
				<DenteSlider
					label="Контраст (ширина окна)"
					min={400}
					max={6000}
					step={50}
					value={windowWidth}
					unit="HU"
					onChange={(val) => onChangeWindowWidth?.(val)}
					showMinMax
					testId="cbct-header-slider-ww"
				/>

				<DenteSlider
					label="Яркость (уровень окна)"
					min={-1000}
					max={3000}
					step={25}
					value={windowLevel}
					unit="HU"
					onChange={(val) => onChangeWindowLevel?.(val)}
					showMinMax
					testId="cbct-header-slider-wl"
				/>
			</div>

			{(onChangeGamma || onChangeDenoiseAmount || onChangeSharpenAmount || onToggleMetalArtifactReduction || _onToggleUnsharp) && (
				<div className="flex flex-col gap-2 pt-1.5 border-t border-[var(--line)]">
					<span className="text-[10px] font-semibold text-[var(--text-muted)]">
						Качество среза
					</span>
					{onChangeGamma && (
						<DenteSlider
							label="Гамма"
							min={0.4}
							max={2.4}
							step={0.05}
							value={gamma}
							formatValue={(val) => val.toFixed(2).replace(".", ",")}
							onChange={onChangeGamma}
							showMinMax
							testId="cbct-header-slider-gamma"
						/>
					)}
					{onChangeDenoiseAmount && (
						<DenteSlider
							label="Шумоподавление"
							min={0}
							max={1}
							step={0.05}
							value={denoiseAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeDenoiseAmount}
							showMinMax
							testId="cbct-header-slider-denoise"
						/>
					)}
					{onChangeSharpenAmount && (
						<DenteSlider
							label="Резкость"
							min={0}
							max={1}
							step={0.05}
							value={sharpenAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeSharpenAmount}
							showMinMax
							testId="cbct-header-slider-sharpen"
						/>
					)}
					{onToggleMetalArtifactReduction && (
						<DenteCheckbox
							checked={metalArtifactReduction}
							onCheckedChange={onToggleMetalArtifactReduction}
							label="Меньше полос от металла"
							data-testid="cbct-header-toggle-metal-reduction"
						/>
					)}
					{!onChangeSharpenAmount && _onToggleUnsharp && (
						<DenteCheckbox
							checked={Boolean(_isUnsharpActive)}
							onCheckedChange={() => _onToggleUnsharp()}
							label="Повысить резкость"
							data-testid="cbct-header-toggle-unsharp"
						/>
					)}
				</div>
			)}
		</div>
	);
};
