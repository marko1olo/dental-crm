import { Sparkles } from "lucide-react";
import React from "react";
import type { ImagingStudy } from "../../imaging/types.js";

export interface MobileShowcaseCanvasProps {
	comparisonMode: "single" | "split";
	effectivePreviewUrl?: string | null | undefined;
	computedFilter: string;
	comparisonStudy?: ImagingStudy | null | undefined;
}

export const MobileShowcaseCanvas: React.FC<MobileShowcaseCanvasProps> = ({
	comparisonMode,
	effectivePreviewUrl,
	computedFilter,
	comparisonStudy,
}) => {
	return (
		<div className="flex-1 flex flex-col items-center justify-center my-3 relative overflow-hidden">
			{comparisonMode === "single" || !comparisonStudy ? (
				<div className="w-full h-full max-h-[60vh] flex flex-col items-center justify-center relative">
					{effectivePreviewUrl ? (
						<img
							src={effectivePreviewUrl}
							alt="Снимок для пациента"
							className="max-w-full max-h-full object-contain rounded-2xl shadow-2xl border border-white/10"
							style={{ filter: computedFilter }}
						/>
					) : (
						<div className="w-64 h-64 rounded-2xl bg-[var(--paper)] border border-[rgba(94,234,212,0.45)] flex items-center justify-center text-[var(--palette-teal-200)] text-sm font-semibold text-center p-4">
							Интраоральный снимок готов к объяснению плана лечения
						</div>
					)}
					<div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-black/75 backdrop-blur-sm border border-[rgba(94,234,212,0.40)] text-xs font-bold text-[var(--palette-teal-200)] flex items-center gap-1.5">
						<Sparkles size={14} />
						<span>Фокус внимания врача</span>
					</div>
				</div>
			) : (
				<div className="w-full h-full max-h-[60vh] grid grid-cols-2 gap-2">
					<div className="relative flex flex-col items-center justify-center bg-[var(--paper-soft)] rounded-2xl overflow-hidden border border-[var(--line)]">
						<div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-bold text-slate-200 font-mono">
							До лечения
						</div>
						{comparisonStudy.previewUrl ? (
							<img
								src={comparisonStudy.previewUrl}
								alt="До лечения"
								className="w-full h-full object-contain"
							/>
						) : (
							<span className="text-xs text-[var(--ink-muted)]">Архивный снимок</span>
						)}
					</div>
					<div className="relative flex flex-col items-center justify-center bg-[var(--paper-soft)] rounded-2xl overflow-hidden border border-[rgba(94,234,212,0.45)]">
						<div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[var(--primary)] text-[10px] font-bold text-[var(--primary-fg)] font-mono">
							Сегодня
						</div>
						{effectivePreviewUrl ? (
							<img
								src={effectivePreviewUrl}
								alt="Текущий снимок"
								className="w-full h-full object-contain"
								style={{ filter: computedFilter }}
							/>
						) : (
							<span className="text-xs text-slate-500">Текущий снимок</span>
						)}
					</div>
				</div>
			)}
		</div>
	);
};
