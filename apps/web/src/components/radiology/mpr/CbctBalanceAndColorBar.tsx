/**
 * CbctBalanceAndColorBar.tsx — Always-visible workstation bar for Window/Level,
 * Sharpness, Clinical Tissue Presets, Color LUTs, and CBCT Settings.
 */

import React from "react";
import { Settings2, SlidersHorizontal, SunMoon } from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui";
import { CLINICAL_RADIOLOGY_PRESETS } from "../cbctLutMath";

export interface CbctBalanceAndColorBarProps {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly onChangeWindowWidth: (val: number) => void;
	readonly onChangeWindowLevel: (val: number) => void;
	readonly sharpenAmount: number;
	readonly onChangeSharpenAmount: (val: number) => void;
	readonly colorMap: string;
	readonly onChangeColorMap: (mode: string) => void;
	readonly activePresetId: string;
	readonly onSelectPreset: (presetId: string) => void;
	readonly invertColors: boolean;
	readonly onToggleInvertColors: () => void;
	readonly onOpenSettings: () => void;
}

const TOOLBAR_PRESET_IDS = ["teeth", "bone", "endo", "sinus", "soft", "mip"] as const;

const COLOR_LUT_OPTIONS = [
	{ id: "grayscale", label: "Ч/Б" },
	{ id: "warm_bone", label: "Тёпл.кость" },
	{ id: "enamel_dentin", label: "Эмаль" },
	{ id: "bone_density", label: "Спектр" },
] as const;

export const CbctBalanceAndColorBar: React.FC<CbctBalanceAndColorBarProps> = ({
	windowWidth,
	windowLevel,
	onChangeWindowWidth,
	onChangeWindowLevel,
	colorMap,
	onChangeColorMap,
	activePresetId,
	onSelectPreset,
	invertColors,
	onToggleInvertColors,
	onOpenSettings,
}) => {
	const presets = TOOLBAR_PRESET_IDS.map((id) =>
		CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === id),
	).filter((p): p is NonNullable<typeof p> => Boolean(p));

	const selectedPresetId = presets.some((p) => p.id === activePresetId)
		? activePresetId
		: presets[0]?.id ?? "teeth";

	const selectedColorMap = COLOR_LUT_OPTIONS.some((lut) => lut.id === colorMap)
		? colorMap
		: "grayscale";

	return (
		<div
			className="shrink-0 bg-[var(--paper-soft)] border-b border-[var(--line)] px-2.5 py-1 flex items-center justify-between gap-2 text-xs select-none z-20"
			data-testid="cbct-balance-color-bar"
		>
			{/* 1. Clinical Tissue Preset Select + Color LUT Select + Inversion */}
			<div className="flex items-center gap-1.5 min-w-0">
				<div className="w-[92px] sm:w-[116px] shrink-0">
					<DenteSelect
						ariaLabel="Режим визуализации"
						testId="cbct-preset-select"
						value={selectedPresetId}
						onChange={onSelectPreset}
						className="md:[&>button]:h-7 md:[&>button]:min-h-[28px] md:[&>button]:px-2.5 md:[&>button]:text-xs max-md:[&>button]:h-9 max-md:[&>button]:min-h-[36px] max-md:[&>button]:px-2 max-md:[&>button]:text-xs"
						options={presets.map((p) => ({
							value: p.id,
							label: p.shortLabel,
						}))}
					/>
				</div>

				<div className="w-[100px] sm:w-[126px] shrink-0">
					<DenteSelect
						ariaLabel="Цветовая палитра"
						testId="cbct-lut-select"
						value={selectedColorMap}
						onChange={onChangeColorMap}
						className="md:[&>button]:h-7 md:[&>button]:min-h-[28px] md:[&>button]:px-2.5 md:[&>button]:text-xs max-md:[&>button]:h-9 max-md:[&>button]:min-h-[36px] max-md:[&>button]:px-2 max-md:[&>button]:text-xs"
						options={COLOR_LUT_OPTIONS.map((lut) => ({
							value: lut.id,
							label: lut.label,
						}))}
					/>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleInvertColors}
					title="Негатив / Светлый снимок (Инверсия)"
					data-testid="cbct-preset-inversion-btn"
					aria-pressed={invertColors}
					className={`h-7 min-h-0 max-md:min-h-[36px] max-md:h-9 w-9 sm:w-auto px-0 sm:px-2.5 rounded-lg text-[11px] gap-1 whitespace-nowrap shrink-0 border transition-colors ${
						invertColors
							? "[&.dente-ui-btn]:bg-[var(--primary)]/15 [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/60 font-semibold"
							: "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] [&.dente-ui-btn]:border-[var(--line)] font-medium"
					}`}
					leftIcon={<SunMoon className="w-3.5 h-3.5 shrink-0" />}
				>
					<span className="hidden sm:inline">Инверсия</span>
				</DenteButton>
			</div>

			{/* 2. Live Brightness (L), Contrast (W), Sharpness Sliders (desktop; mobile in Settings drawer) */}
			<div className="hidden md:flex items-center gap-2 md:gap-3 min-w-0 shrink-0">
				<label className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] whitespace-nowrap min-w-0">
					<SlidersHorizontal className="w-3 h-3 text-[var(--primary)] shrink-0" />
					<span>Яркость</span>
					<input
						type="range"
						min={-500}
						max={2500}
						step={25}
						value={windowLevel}
						onChange={(e) => onChangeWindowLevel(Number(e.target.value))}
						data-testid="cbct-bar-slider-wl"
						className="flex-1 min-w-0 md:w-20 md:flex-none h-1.5 accent-[var(--primary)] cursor-pointer"
						aria-label="Яркость (L)"
					/>
					<span className="font-mono text-[10px] text-[var(--ink)] w-8 md:w-9 text-right tabular-nums shrink-0">
						{windowLevel}
					</span>
				</label>

				<label className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] whitespace-nowrap min-w-0">
					<span>Контраст</span>
					<input
						type="range"
						min={400}
						max={5000}
						step={50}
						value={windowWidth}
						onChange={(e) => onChangeWindowWidth(Number(e.target.value))}
						data-testid="cbct-bar-slider-ww"
						className="flex-1 min-w-0 md:w-20 md:flex-none h-1.5 accent-[var(--primary)] cursor-pointer"
						aria-label="Контраст (W)"
					/>
					<span className="font-mono text-[10px] text-[var(--ink)] w-9 text-right tabular-nums shrink-0">
						{windowWidth}
					</span>
				</label>
			</div>

			{/* 3. CBCT Settings Button */}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onOpenSettings}
				data-testid="cbct-open-settings-btn"
				className="h-7 min-h-0 max-md:h-9 max-md:min-h-[36px] w-9 xl:w-auto px-0 xl:px-2.5 rounded-lg text-[11px] font-medium gap-1.5 whitespace-nowrap shrink-0"
				title="Параметры КТ по умолчанию"
				leftIcon={<Settings2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
			>
				<span className="hidden xl:inline">Настройки КТ</span>
			</DenteButton>
		</div>
	);
};
