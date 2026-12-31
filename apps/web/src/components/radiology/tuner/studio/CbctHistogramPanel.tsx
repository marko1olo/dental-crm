/**
 * DENTE CRM — CBCT Telemetry HUD & Density Analysis Panel
 * Realtime voxel telemetry, HU cursor inspector, and Misch bone density classification.
 * Standards: DICOM Part 3 PS 3.3. Mandate 8b (< 800 lines).
 */

import React from "react";
import { Activity, Gauge } from "lucide-react";
import { classifyBoneDensityMisch, type TunerParams } from "../cbctTunerTypes";

export interface CbctHistogramPanelProps {
	readonly params: TunerParams;
	readonly cursorHU: number | null;
}

export const CbctHistogramPanel: React.FC<CbctHistogramPanelProps> = ({
	params,
	cursorHU,
}) => {
	const densityInfo = cursorHU !== null ? classifyBoneDensityMisch(cursorHU) : null;

	return (
		<div className="p-2.5 rounded-lg bg-[color-mix(in_srgb,var(--palette-graphite-900)_90%,transparent)] border border-[var(--palette-teal-400)]/30 flex flex-col gap-2 shadow-lg shrink-0">
			{/* Header */}
			<div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--palette-teal-300)]">
				<span className="flex items-center gap-1.5">
					<Activity className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" aria-hidden="true" />
					Параметры КЛКТ
				</span>
				<span className="text-[10px] font-mono font-normal text-[var(--palette-graphite-300)]">В реальном времени</span>
			</div>

			{/* Telemetry Key-Value String */}
			<div
				className="font-mono text-xs text-[var(--palette-graphite-100)] bg-[var(--palette-graphite-950)]/80 p-2.5 rounded-md border border-[var(--palette-graphite-750)] break-all leading-relaxed"
				data-testid="cbct-tuner-hud-string"
			>
				<div className="flex justify-between border-b border-[var(--palette-graphite-800)] pb-1">
					<span className="text-[var(--palette-graphite-300)]">Ширина (WW):</span>
					<span className="font-bold text-[var(--palette-teal-300)]">{params.windowWidth} HU</span>
				</div>
				<div className="flex justify-between border-b border-[var(--palette-graphite-800)] py-1">
					<span className="text-[var(--palette-graphite-300)]">Уровень (WL):</span>
					<span className="font-bold text-[var(--palette-teal-300)]">{params.windowLevel} HU</span>
				</div>
				<div className="flex justify-between border-b border-[var(--palette-graphite-800)] py-1">
					<span className="text-[var(--palette-graphite-300)]">Гамма:</span>
					<span className="font-bold text-[var(--darkroom-warn)]">{params.gamma.toFixed(2)}</span>
				</div>
				<div className="flex justify-between border-b border-[var(--palette-graphite-800)] py-1">
					<span className="text-[var(--palette-graphite-300)]">Soft-Knee (эмаль):</span>
					<span className="font-bold text-[var(--darkroom-ok)]">
						{params.useSoftKnee ? `${params.softKneeCeiling}/255` : "Выкл. (линейно)"}
					</span>
				</div>
				<div className="flex justify-between border-b border-[var(--palette-graphite-800)] py-1">
					<span className="text-[var(--palette-graphite-300)]">Отсечка воздуха:</span>
					<span className="font-bold text-[var(--darkroom-info)]">{params.airCutoffHU} HU</span>
				</div>
				<div className="flex justify-between pt-1">
					<span className="text-[var(--palette-graphite-300)]">Толщина среза:</span>
					<span className="font-bold text-[var(--darkroom-violet)]">
						{params.sliceThicknessMm <= 0.01
							? "0.0 мм (нативный)"
							: `${params.sliceThicknessMm.toFixed(1)} мм (${params.projectionMode})`}
					</span>
				</div>
			</div>

			{/* Misch Bone Density Live Indicator */}
			{densityInfo && (
				<div className="p-2 rounded-md bg-[var(--palette-graphite-950)] border border-[var(--line)] flex items-center justify-between text-xs font-mono">
					<span className="text-[var(--palette-graphite-300)] flex items-center gap-1">
						<Gauge className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" aria-hidden="true" />
						Курсор:
					</span>
					<span className={`font-bold ${densityInfo.colorClass}`}>
						{densityInfo.label}
					</span>
				</div>
			)}
		</div>
	);
};
