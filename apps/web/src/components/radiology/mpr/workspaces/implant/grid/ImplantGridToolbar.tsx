import React from "react";
import { Grid2X2, Sparkles, Ruler, ChevronLeft, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import { DenteButton } from "../../../../../ui";

export const STEP_OPTIONS = [
	{ step: 1.0, label: "1.0 мм", desc: "Высокая точность (шаг 1 мм)" },
	{ step: 1.5, label: "1.5 мм", desc: "Детальный шаг (1.5 мм)" },
	{ step: 2.0, label: "2.0 мм", desc: "Стандартный шаг (2 мм)" },
	{ step: 3.0, label: "3.0 мм", desc: "Обзорный шаг (3 мм)" },
] as const;

export const GRID_SIZE_OPTIONS = [4, 6, 9, 12, 16] as const;

export interface ImplantGridToolbarProps {
	readonly totalSlices: number;
	readonly activeCrossSectionIdx: number;
	readonly nearestToothFdi?: string | null | undefined;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly gamma: number;
	readonly slabThicknessMm: number;
	readonly crossSectionStepMm: number;
	readonly onChangeCrossSectionStepMm?: ((step: number) => void) | undefined;
	readonly showMorphometryLines: boolean;
	readonly onToggleMorphometry: () => void;
	readonly onNavigate: (delta: number) => void;
	readonly gridCount: number;
	readonly onSetGridCount: (count: number) => void;
	readonly onToggleMaximize?: (() => void) | undefined;
	readonly isMaximized?: boolean | undefined;
}

export const ImplantGridToolbar: React.FC<ImplantGridToolbarProps> = ({
	totalSlices, activeCrossSectionIdx, nearestToothFdi, windowWidth, windowLevel, gamma, slabThicknessMm,
	crossSectionStepMm, onChangeCrossSectionStepMm, showMorphometryLines, onToggleMorphometry,
	onNavigate, gridCount, onSetGridCount, onToggleMaximize, isMaximized = false,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between px-2.5 py-1.5 bg-[var(--paper-strong)] border-b border-[var(--line)] shrink-0 gap-x-2 gap-y-1 text-xs">
			<div className="flex items-center gap-1.5 shrink-0">
				<div className="flex items-center gap-1 text-[var(--primary)] font-bold shrink-0">
					<Grid2X2 className="w-3.5 h-3.5 shrink-0" /><span className="hidden 2xl:inline whitespace-nowrap">Срезы гребня</span>
				</div>
				{totalSlices > 0 && (
					<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-semibold whitespace-nowrap shrink-0" data-testid="cbct-grid-active-indicator">
						#{activeCrossSectionIdx + 1}/{totalSlices}{nearestToothFdi && ` · #${nearestToothFdi}`}
					</span>
				)}
				<div className="hidden 2xl:flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[10px] font-mono text-[var(--ink-muted)] whitespace-nowrap" data-testid="cbct-grid-canonical-contrast-badge">
					<Sparkles className="w-3 h-3 text-[var(--primary)] shrink-0" />
					<span>W:{windowWidth} / L:{windowLevel} · {slabThicknessMm.toFixed(1)} мм</span>
				</div>
			</div>

			<div className="flex items-center gap-0.5 bg-[var(--paper-soft)] p-0.5 rounded border border-[var(--line)] shrink-0" role="group" aria-label="Шаг срезов (мм)">
				<span className="text-[10px] text-[var(--ink-muted)] px-1 font-semibold hidden 2xl:inline">Шаг:</span>
				{STEP_OPTIONS.map((opt) => {
					const isCur = Math.abs((crossSectionStepMm ?? 2.0) - opt.step) < 0.2;
					return (
						<DenteButton
							key={opt.step}
							variant="ghost"
							size="sm"
							onClick={() => onChangeCrossSectionStepMm?.(opt.step)}
							style={{ paddingInline: 5 }}
							className={`h-6 min-h-0 rounded text-[10px] font-mono font-bold whitespace-nowrap ${
								isCur ? "bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/40 shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							title={opt.desc}
							data-testid={`cbct-grid-step-${opt.step}`}
						>
							{opt.step.toFixed(1)} мм
						</DenteButton>
					);
				})}
			</div>

			<div className="flex items-center gap-1 shrink-0">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleMorphometry}
					style={{ paddingInline: 6 }}
					className={`h-6 min-h-0 rounded text-[10px] font-bold border gap-1 ${
						showMorphometryLines ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/40" : "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"
					}`}
					title={showMorphometryLines ? "Скрыть замеры W2/W4/W6" : "Показать замеры гребня W2/W4/W6"}
					data-testid="cbct-grid-toggle-calipers"
					leftIcon={<Ruler className="w-3 h-3 shrink-0" />}
				>
					<span className="hidden lg:inline">W2/W4/W6</span>
				</DenteButton>

				<div className="flex items-center gap-0.5">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onNavigate(-1)}
						disabled={activeCrossSectionIdx <= 0}
						style={{ paddingInline: 0 }}
						className="h-6 min-h-0 w-6 rounded shadow-none"
						title="Предыдущий срез"
						aria-label="Предыдущий срез"
						data-testid="cbct-grid-nav-prev"
						leftIcon={<ChevronLeft className="w-3.5 h-3.5 shrink-0" />}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onNavigate(1)}
						disabled={activeCrossSectionIdx >= totalSlices - 1}
						style={{ paddingInline: 0 }}
						className="h-6 min-h-0 w-6 rounded shadow-none"
						title="Следующий срез"
						aria-label="Следующий срез"
						data-testid="cbct-grid-nav-next"
						leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>

				<div className="hidden sm:flex items-center gap-0.5 pl-1 border-l border-[var(--line)]">
					{GRID_SIZE_OPTIONS.map((num) => (
						<DenteButton
							key={num}
							variant="ghost"
							size="sm"
							onClick={() => onSetGridCount(num)}
							style={{ paddingInline: 0 }}
							className={`w-5 h-5 min-h-0 rounded text-[10px] font-bold font-mono ${gridCount === num ? "bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/40" : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"}`}
						>
							{num}
						</DenteButton>
					))}
				</div>

				{onToggleMaximize && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onToggleMaximize}
						style={{ paddingInline: 0 }}
						className="h-6 min-h-0 w-6 rounded ml-1 shadow-none"
						data-testid="cbct-grid-maximize-btn"
						aria-label={isMaximized ? "Свернуть сетку" : "Развернуть сетку"}
						leftIcon={isMaximized ? <Minimize2 className="w-3.5 h-3.5 shrink-0" /> : <Maximize2 className="w-3.5 h-3.5 shrink-0" />}
					/>
				)}
			</div>
		</div>
	);
};
