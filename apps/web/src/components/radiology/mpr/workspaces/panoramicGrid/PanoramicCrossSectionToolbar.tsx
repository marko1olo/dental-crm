import React from "react";
import { Grid2X2, ChevronLeft, ChevronRight } from "lucide-react";
import { DenteButton } from "../../../../ui";

export const STEP_OPTIONS = [
	{ step: 1.0, label: "1 мм" },
	{ step: 1.5, label: "1.5 мм" },
	{ step: 2.0, label: "2 мм" },
] as const;

export const COUNT_OPTIONS = [3, 5, 7, 9, 12, 16] as const;

export type PanoramicSliceCountOption = number;

export interface PanoramicCrossSectionToolbarProps {
	readonly activeStep: number;
	readonly onStepChange: (step: number) => void;
	readonly sliceCount: PanoramicSliceCountOption;
	readonly onSliceCountChange: (count: PanoramicSliceCountOption) => void;
	readonly onNavigateCenter: (delta: number) => void;
	readonly activeCrossSectionIdx: number;
	readonly totalSectionsCount: number;
}

export const PanoramicCrossSectionToolbar: React.FC<PanoramicCrossSectionToolbarProps> = ({
	activeStep, onStepChange, sliceCount, onSliceCountChange,
	onNavigateCenter, activeCrossSectionIdx, totalSectionsCount,
}) => {
	return (
		<div className="min-h-8 py-1 px-1.5 sm:px-2 bg-[var(--paper-strong)] border-b border-[var(--line)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-1 sm:gap-1.5 text-xs shrink-0">
			<div className="hidden sm:flex items-center gap-1.5 min-w-0 shrink-0">
				<Grid2X2 className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
				<span className="font-medium text-[var(--ink)] text-[11px] truncate">Срезы гребня</span>
			</div>

			<div className="flex flex-wrap sm:flex-nowrap items-center gap-1 sm:gap-1.5 min-w-0">
				<div className="flex items-center shrink-0 bg-[var(--paper-soft)] rounded border border-[var(--line)] p-0.5 text-[11px]" role="group" aria-label="Шаг срезов">
					<span className="text-[var(--ink-muted)] px-1 font-semibold hidden sm:inline">Шаг:</span>
					{STEP_OPTIONS.map((opt) => {
						const isCur = Math.abs(activeStep - opt.step) < 0.2;
						return (
							<DenteButton
								key={opt.step}
								variant="ghost"
								size="sm"
								onClick={() => onStepChange(opt.step)}
								className={`md:h-7 md:min-h-[28px] md:px-1.5 md:text-[11px] max-md:min-h-[44px] max-md:h-11 max-md:px-2 max-md:text-xs rounded font-mono font-medium ${
									isCur ? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.45)] font-semibold shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
								}`}
								title={`Шаг нарезки ${opt.label}`}
								data-testid={`cbct-grid-step-${opt.step}`}
							>
								{opt.label}
							</DenteButton>
						);
					})}
				</div>

				<div className="flex items-center shrink-0 bg-[var(--paper-soft)] rounded border border-[var(--line)] p-0.5 text-[11px]" role="group" aria-label="Количество срезов">
					<span className="text-[var(--ink-muted)] px-1 font-semibold hidden md:inline">Срезов:</span>
					{COUNT_OPTIONS.map((cnt) => {
						const isCur = sliceCount === cnt;
						return (
							<DenteButton
								key={cnt}
								variant="ghost"
								size="sm"
								onClick={() => onSliceCountChange(cnt)}
								className={`md:h-7 md:min-h-[28px] md:min-w-[28px] md:px-2 md:text-[11px] max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 max-md:text-xs rounded font-mono font-medium ${
									isCur ? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.45)] font-semibold shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
								}`}
								title={`${cnt} срезов`}
								data-testid={`cbct-grid-count-${cnt}`}
							>
								{cnt}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="flex items-center gap-1 shrink-0 ml-auto">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onNavigateCenter(-1)}
					disabled={activeCrossSectionIdx <= 0}
					className="p-0 md:px-0 max-md:px-0 md:min-h-[28px] md:h-7 md:w-7 md:min-w-[28px] max-md:min-h-[44px] max-md:h-11 max-md:w-11 max-md:min-w-[44px] rounded shadow-none"
					title="Сдвиг центра назад"
					aria-label="Сдвиг центра назад"
					data-testid="cbct-grid-nav-prev"
					leftIcon={<ChevronLeft className="w-3.5 h-3.5 shrink-0" />}
				/>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onNavigateCenter(1)}
					disabled={totalSectionsCount === 0 || activeCrossSectionIdx >= totalSectionsCount - 1}
					className="p-0 md:px-0 max-md:px-0 md:min-h-[28px] md:h-7 md:w-7 md:min-w-[28px] max-md:min-h-[44px] max-md:h-11 max-md:w-11 max-md:min-w-[44px] rounded shadow-none"
					title="Сдвиг центра вперед"
					aria-label="Сдвиг центра вперед"
					data-testid="cbct-grid-nav-next"
					leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
				/>
			</div>
		</div>
	);
};
