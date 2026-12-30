import React from "react";
import { DenteSlider } from "../../ui";

interface DoctorCbctThicknessSlidersProps {
	airCutoffHU: number;
	onAirCutoffChange: (v: number) => void;
	mprThicknessMm: number;
	onMprThicknessChange: (v: number) => void;
	panoThicknessMm: number;
	onPanoThicknessChange: (v: number) => void;
}

export function DoctorCbctThicknessSliders({
	airCutoffHU, onAirCutoffChange,
	mprThicknessMm, onMprThicknessChange,
	panoThicknessMm, onPanoThicknessChange,
}: DoctorCbctThicknessSlidersProps) {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
			<div className="p-2.5 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1">
				<div className="flex items-center justify-between text-[11px] font-bold text-[var(--palette-graphite-100)]">
					<span>Отсечение воздуха</span>
					<span className="font-mono text-[var(--palette-teal-200)]">{airCutoffHU} HU</span>
				</div>
				<DenteSlider
					ariaLabel="Отсечение воздуха"
					showValueBadge={false}
					min={-1000}
					max={0}
					step={25}
					value={airCutoffHU}
					onChange={onAirCutoffChange}
				/>
			</div>
			<div className="p-2.5 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1">
				<div className="flex items-center justify-between text-[11px] font-bold text-[var(--palette-graphite-100)]">
					<span>Толщина MPR</span>
					<span className="font-mono text-[var(--palette-teal-200)]">{mprThicknessMm.toFixed(1)} мм</span>
				</div>
				<DenteSlider
					ariaLabel="Толщина MPR"
					showValueBadge={false}
					min={0.5}
					max={10.0}
					step={0.5}
					value={mprThicknessMm}
					onChange={(v) => onMprThicknessChange(Number(v.toFixed(1)))}
				/>
			</div>
			<div className="p-2.5 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] space-y-1">
				<div className="flex items-center justify-between text-[11px] font-bold text-[var(--palette-graphite-100)]">
					<span>Слой ОПТГ</span>
					<span className="font-mono text-[var(--palette-teal-200)]">{panoThicknessMm.toFixed(1)} мм</span>
				</div>
				<DenteSlider
					ariaLabel="Слой ОПТГ"
					showValueBadge={false}
					min={1.0}
					max={16.0}
					step={0.5}
					value={panoThicknessMm}
					onChange={(v) => onPanoThicknessChange(Number(v.toFixed(1)))}
				/>
			</div>
		</div>
	);
}
