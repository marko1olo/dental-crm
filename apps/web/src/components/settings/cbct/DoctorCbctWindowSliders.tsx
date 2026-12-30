import { Sliders, Sparkles } from "lucide-react";
import React from "react";
import { CANONICAL_CBCT_SETTINGS } from "../../radiology/cbctLutMath";
import { DenteSlider } from "../../ui";

interface DoctorCbctWindowSlidersProps {
	windowWidth: number;
	onWindowWidthChange: (v: number) => void;
	windowLevel: number;
	onWindowLevelChange: (v: number) => void;
	gamma: number;
	onGammaChange: (v: number) => void;
}

export function DoctorCbctWindowSliders({
	windowWidth, onWindowWidthChange,
	windowLevel, onWindowLevelChange,
	gamma, onGammaChange,
}: DoctorCbctWindowSlidersProps) {
	return (
		<>
			{/* 1. Window Width */}
			<div className="p-3 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1.5">
				<div className="flex items-center justify-between">
					<label className="text-xs font-bold text-[var(--palette-graphite-100)] flex items-center gap-1.5">
						<Sliders size={14} className="text-[var(--palette-teal-300)]" />
						<span>Ширина окна (Window Width)</span>
					</label>
					<div className="flex items-center gap-2">
						<span className="text-xs font-mono font-bold text-[var(--palette-teal-200)]">{windowWidth} HU</span>
						<span className="text-[10px] text-[var(--palette-graphite-200)]">{`(базово: ${CANONICAL_CBCT_SETTINGS.windowWidth})`}</span>
					</div>
				</div>
				<DenteSlider
					ariaLabel="Ширина окна (Window Width)"
					showValueBadge={false}
					min={400}
					max={5000}
					step={25}
					value={windowWidth}
					onChange={onWindowWidthChange}
				/>
				<div className="flex items-center justify-between text-[10px] text-[var(--palette-graphite-200)]">
					<span>400 HU (контраст)</span> <span>Динамический диапазон серого</span> <span>5000 HU (мягкий)</span>
				</div>
			</div>

			{/* 2. Window Level */}
			<div className="p-3 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1.5">
				<div className="flex items-center justify-between">
					<label className="text-xs font-bold text-[var(--palette-graphite-100)] flex items-center gap-1.5">
						<Sliders size={14} className="text-[var(--palette-teal-300)]" />
						<span>Уровень окна (Window Level / Center)</span>
					</label>
					<div className="flex items-center gap-2">
						<span className="text-xs font-mono font-bold text-[var(--palette-teal-200)]">{windowLevel} HU</span>
						<span className="text-[10px] text-[var(--palette-graphite-200)]">{`(базово: ${CANONICAL_CBCT_SETTINGS.windowLevel})`}</span>
					</div>
				</div>
				<DenteSlider
					ariaLabel="Уровень окна (Window Level)"
					showValueBadge={false}
					min={-200}
					max={2000}
					step={25}
					value={windowLevel}
					onChange={onWindowLevelChange}
				/>
				<div className="flex items-center justify-between text-[10px] text-[var(--palette-graphite-200)]">
					<span>-200 HU (ткани)</span> <span>Центральная яркость анатомических структур</span> <span>+2000 HU (эмаль)</span>
				</div>
			</div>

			{/* 3. Gamma */}
			<div className="p-3 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1.5">
				<div className="flex items-center justify-between">
					<label className="text-xs font-bold text-[var(--palette-graphite-100)] flex items-center gap-1.5">
						<Sparkles size={14} className="text-[var(--palette-teal-300)]" />
						<span>Гамма-коррекция (Gamma)</span>
					</label>
					<div className="flex items-center gap-2">
						<span className="text-xs font-mono font-bold text-[var(--palette-teal-200)]">{gamma.toFixed(2)}</span>
						<span className="text-[10px] text-[var(--palette-graphite-200)]">{`(базово: ${CANONICAL_CBCT_SETTINGS.gamma.toFixed(2)})`}</span>
					</div>
				</div>
				<DenteSlider
					ariaLabel="Гамма-коррекция (Gamma)"
					showValueBadge={false}
					min={0.5}
					max={2.5}
					step={0.05}
					value={gamma}
					onChange={(v) => onGammaChange(Number(v.toFixed(2)))}
				/>
				<div className="flex items-center justify-between text-[10px] text-[var(--palette-graphite-200)]">
					<span>0.50 (линейная)</span> <span>Выделение трабекулярного рисунка кости</span> <span>2.50 (глубокие тени)</span>
				</div>
			</div>
		</>
	);
}
