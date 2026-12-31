/**
 * DENTE CRM — CBCT Contrast & Projection Sliders Panel
 * Precision clinical controls for Window Width, Window Level, Gamma, Soft-Knee, Air Cutoff, Slab Thickness.
 * Strict adherence to cbctDarkCockpitInquisition and Mandate 8b (< 800 lines).
 */

import React from "react";
import type { TunerParams, TunerProjectionMode } from "../cbctTunerTypes";
import { DenteButton, DenteCheckbox, DenteSlider } from "../../../ui";

const PROJECTION_MODES: readonly TunerProjectionMode[] = [
	"native",
	"average",
	"mip",
	"ray_sum",
];

export interface CbctSlidersPanelProps {
	readonly params: TunerParams;
	readonly onSetParams: React.Dispatch<React.SetStateAction<TunerParams>>;
}

export const CbctSlidersPanel: React.FC<CbctSlidersPanelProps> = ({
	params,
	onSetParams,
}) => {
	return (
		<div className="flex flex-col gap-3">
			{/* 1. Window Width (WW) */}
			<DenteSlider
				label="Ширина окна (Window Width)"
				min={400}
				max={5000}
				step={25}
				value={params.windowWidth}
				unit="HU"
				onChange={(val) => onSetParams((p) => ({ ...p, windowWidth: val }))}
				showMinMax
				className="cbct-slider--cyan"
				testId="cbct-slider-window-width"
			/>

			{/* 2. Window Level (WL) */}
			<DenteSlider
				label="Уровень окна (Window Level)"
				min={-200}
				max={2000}
				step={25}
				value={params.windowLevel}
				unit="HU"
				onChange={(val) => onSetParams((p) => ({ ...p, windowLevel: val }))}
				showMinMax
				className="cbct-slider--cyan"
				testId="cbct-slider-window-level"
			/>

			{/* 3. Gamma */}
			<DenteSlider
				label="Гамма (Нелинейность)"
				min={0.5}
				max={2.5}
				step={0.05}
				value={params.gamma}
				formatValue={(val) => val.toFixed(2)}
				onChange={(val) => onSetParams((p) => ({ ...p, gamma: val }))}
				showMinMax
				className="cbct-slider--amber"
				testId="cbct-slider-gamma"
			/>

			{/* 4. Soft-Knee Enamel Compression */}
			<div className="flex flex-col gap-1.5 p-2.5 rounded-lg bg-[var(--palette-graphite-900)] border border-[var(--line)]">
				<div className="flex items-center justify-between text-xs gap-2">
					<DenteCheckbox
						label="Потолок эмали (Soft-Knee)"
						checked={params.useSoftKnee}
						onCheckedChange={(checked) =>
							onSetParams((p) => ({ ...p, useSoftKnee: checked }))
						}
						data-testid="cbct-checkbox-soft-knee"
					/>
					<span className="font-mono text-emerald-400 font-bold text-xs shrink-0">
						{params.useSoftKnee ? `${params.softKneeCeiling} / 255` : "ВЫКЛ"}
					</span>
				</div>
				{params.useSoftKnee && (
					<DenteSlider
						ariaLabel="Потолок компрессии эмали"
						min={120}
						max={255}
						step={1}
						value={params.softKneeCeiling}
						showValueBadge={false}
						onChange={(val) =>
							onSetParams((p) => ({ ...p, softKneeCeiling: val }))
						}
						className="cbct-slider--emerald"
						testId="cbct-slider-soft-knee"
					/>
				)}
			</div>

			{/* 5. Air Cutoff HU */}
			<DenteSlider
				label="Отсечка воздуха (Air Cutoff)"
				min={-1000}
				max={0}
				step={25}
				value={params.airCutoffHU}
				unit="HU"
				onChange={(val) => onSetParams((p) => ({ ...p, airCutoffHU: val }))}
				showMinMax
				className="cbct-slider--blue"
				testId="cbct-slider-air-cutoff"
			/>

			{/* 6. Slice Thickness & Projection Mode */}
			<div className="flex flex-col gap-2 p-2.5 rounded-lg bg-[var(--palette-graphite-900)] border border-[var(--line)]">
				<DenteSlider
					label="Толщина среза / Слой ОПТГ"
					min={1.0}
					max={16.0}
					step={0.5}
					value={params.sliceThicknessMm}
					unit="мм"
					formatValue={(val) => val.toFixed(1)}
					onChange={(val) =>
						onSetParams((p) => ({ ...p, sliceThicknessMm: val }))
					}
					className="cbct-slider--purple"
					testId="cbct-slider-thickness"
				/>

				{/* Projection Mode Radio Buttons */}
				<div className="flex flex-col gap-1 mt-1">
					<span className="text-[11px] text-zinc-400 font-semibold">Режим проекции пласта:</span>
					<div className="grid grid-cols-2 gap-1.5">
						{PROJECTION_MODES.map((mode) => (
							<DenteButton
								key={mode}
								variant={params.projectionMode === mode ? "primary" : "secondary"}
								onClick={() => onSetParams((p) => ({ ...p, projectionMode: mode }))}
								className={`py-2 px-2 h-auto min-h-[44px] rounded-md text-[11px] font-semibold ${
									params.projectionMode === mode
										? "bg-[var(--teal-soft)] text-[var(--palette-teal-200)] border-[var(--palette-teal-400)] font-bold shadow-[0_0_8px_rgba(45,212,191,0.25)] hover:bg-[var(--teal-soft)]"
										: "bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-300)] border-[var(--line)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]"
								}`}
								data-testid={`cbct-tuner-mode-${mode}`}
							>
								{mode === "native" && "Нативный (0 мм)"}
								{mode === "average" && "Среднее (Avg)"}
								{mode === "mip" && "MIP (Максимум)"}
								{mode === "ray_sum" && "Ray-Sum (Сумма)"}
							</DenteButton>
						))}
					</div>
				</div>
			</div>

			{/* 7. Invert Colors (X-ray Negative) */}
			<div className="flex items-center justify-between p-2.5 rounded-lg bg-[var(--palette-graphite-900)] border border-[var(--line)]">
				<span className="text-xs text-zinc-300 font-semibold">Инверсия цвета (Рентген):</span>
				<DenteButton
					variant="secondary"
					onClick={() => onSetParams((p) => ({ ...p, invert: !p.invert }))}
					className={`px-3 py-2 h-auto min-h-[44px] rounded-md text-xs font-bold ${
						params.invert
							? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] shadow-[0_0_8px_rgba(245,158,11,0.3)] hover:bg-[var(--warn-bg)]"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					data-testid="cbct-tuner-invert-btn"
				>
					{params.invert ? "Негатив (пленка)" : "Позитив (монитор)"}
				</DenteButton>
			</div>
		</div>
	);
};
