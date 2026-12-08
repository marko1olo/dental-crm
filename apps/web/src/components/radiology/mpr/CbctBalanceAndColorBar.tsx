/**
 * CbctBalanceAndColorBar.tsx — Always-visible workstation bar for Window/Level,
 * Sharpness, Clinical Tissue Presets, Color LUTs, and CBCT Settings.
 */

import React from "react";
import { Settings2, SlidersHorizontal, Sparkles, SunMoon } from "lucide-react";
import { DenteButton } from "../../ui";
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
	sharpenAmount,
	onChangeSharpenAmount,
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

	return (
		<div
			className="shrink-0 bg-[var(--paper-soft)] border-b border-[var(--line)] px-2.5 py-1 flex flex-col md:flex-row md:items-center md:justify-between gap-1.5 md:gap-2 text-xs select-none z-20"
			data-testid="cbct-balance-color-bar"
		>
			{/* 1. Clinical Tissue Presets + Inversion (+ Mobile Settings trigger on right) */}
			<div className="flex items-start justify-between gap-1.5 min-w-0">
				<div className="flex-1 min-w-0 flex flex-wrap md:flex-nowrap items-center gap-1 md:overflow-x-auto no-scrollbar">
					{presets.map((p) => {
						const isActive = activePresetId === p.id && !invertColors;
						return (
							<DenteButton
								key={p.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onSelectPreset(p.id)}
								title={p.descriptionRu}
								data-testid={p.testId}
								aria-pressed={isActive}
								className={`h-7 min-h-0 max-md:min-h-[34px] max-md:h-[34px] px-2 rounded-md text-[11px] whitespace-nowrap shrink-0 border transition-colors ${
									isActive
										? "[&.dente-ui-btn]:bg-[var(--primary)]/15 [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/60 font-semibold shadow-xs"
										: "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] [&.dente-ui-btn]:border-[var(--line)] font-medium"
								}`}
							>
								{p.shortLabel}
							</DenteButton>
						);
					})}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onToggleInvertColors}
						title="Негатив / Светлый снимок (Инверсия)"
						data-testid="cbct-preset-inversion-btn"
						aria-pressed={invertColors}
						className={`h-7 min-h-0 max-md:min-h-[34px] max-md:h-[34px] px-2 rounded-md text-[11px] gap-1 whitespace-nowrap shrink-0 border transition-colors ${
							invertColors
								? "[&.dente-ui-btn]:bg-[var(--primary)]/15 [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/60 font-semibold"
								: "[&.dente-ui-btn]:bg-[var(--paper)] [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] [&.dente-ui-btn]:border-[var(--line)] font-medium"
						}`}
						leftIcon={<SunMoon className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Инверсия</span>
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenSettings}
					className="md:hidden shrink-0 h-8 min-h-0 min-w-[36px] px-2 rounded-lg"
					title="Настройки КТ"
					aria-label="Настройки КТ"
					leftIcon={<Settings2 className="w-3.5 h-3.5 text-[var(--primary)]" />}
				/>
			</div>

			{/* 2. Live Brightness (L), Contrast (W), Sharpness Sliders */}
			<div className="grid grid-cols-2 md:flex items-center gap-2 md:gap-3 min-w-0 shrink-0">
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

				<label className="hidden lg:flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
					<Sparkles className="w-3 h-3 text-[var(--primary)] shrink-0" />
					<span>Резкость</span>
					<input
						type="range"
						min={0}
						max={1}
						step={0.05}
						value={sharpenAmount}
						onChange={(e) => onChangeSharpenAmount(Number(e.target.value))}
						data-testid="cbct-bar-slider-sharpen"
						className="w-16 h-1.5 accent-[var(--primary)] cursor-pointer"
						aria-label="Резкость"
					/>
					<span className="font-mono text-[10px] text-[var(--ink)] w-8 text-right tabular-nums">
						{new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 0 }).format(
							sharpenAmount,
						)}
					</span>
				</label>
			</div>

			{/* 3. Color LUT Switcher + Desktop CBCT Settings Button */}
			<div className="hidden md:flex items-center gap-1.5 shrink-0">
				<div
					className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]"
					role="group"
					aria-label="Цветовая палитра"
				>
					{COLOR_LUT_OPTIONS.map((lut) => {
						const isActive = colorMap === lut.id;
						return (
							<DenteButton
								key={lut.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChangeColorMap(lut.id)}
								data-testid={`cbct-bar-lut-${lut.id}`}
								aria-pressed={isActive}
								className={`h-6 min-h-0 px-2 rounded-md text-[11px] whitespace-nowrap border transition-colors ${
									isActive
										? "[&.dente-ui-btn]:bg-[var(--primary)]/15 [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/60 font-semibold shadow-xs"
										: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper-soft)] font-medium"
								}`}
							>
								{lut.label}
							</DenteButton>
						);
					})}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenSettings}
					data-testid="cbct-open-settings-btn"
					className="h-7 min-h-0 px-2.5 rounded-lg text-[11px] font-medium gap-1.5 whitespace-nowrap"
					title="Параметры КТ по умолчанию"
					leftIcon={<Settings2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
				>
					<span className="hidden xl:inline">Настройки КТ</span>
				</DenteButton>
			</div>
		</div>
	);
};
