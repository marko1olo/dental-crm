import React, { useMemo } from "react";
import { Ruler, ChevronLeft, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect } from "../../../../../ui";

export const STEP_OPTIONS = [
	{ step: 1.0, label: "1.0 мм", desc: "Высокая точность (шаг 1 мм)" },
	{ step: 1.5, label: "1.5 мм", desc: "Детальный шаг (1.5 мм)" },
	{ step: 2.0, label: "2.0 мм", desc: "Стандартный шаг (2 мм)" },
	{ step: 3.0, label: "3.0 мм", desc: "Обзорный шаг (3 мм)" },
] as const;

export const GRID_SIZE_OPTIONS = [2, 4, 6, 9] as const;

export type ImplantGridViewMode = "mpr_mode" | "pano_cross_mode" | "pano_grid_mode";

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
	readonly viewMode?: ImplantGridViewMode | undefined;
	readonly onChangeViewMode?: ((mode: ImplantGridViewMode) => void) | undefined;
}

export const ImplantGridToolbar: React.FC<ImplantGridToolbarProps> = ({
	totalSlices, activeCrossSectionIdx, nearestToothFdi,
	crossSectionStepMm, onChangeCrossSectionStepMm, showMorphometryLines, onToggleMorphometry,
	onNavigate, gridCount, onSetGridCount, onToggleMaximize, isMaximized = false,
	viewMode, onChangeViewMode,
}) => {
	const resolvedStep = useMemo(() => {
		const cur = crossSectionStepMm ?? 2.0;
		const matched = STEP_OPTIONS.find((opt) => Math.abs(cur - opt.step) < 0.2);
		return String(matched ? matched.step : 2.0);
	}, [crossSectionStepMm]);

	return (
		<div className="flex items-center justify-between flex-nowrap px-1.5 py-1 bg-[var(--paper-strong)] border-b border-[var(--line)] shrink-0 gap-1 text-xs overflow-hidden">
			<div className="flex items-center gap-1 min-w-0 shrink-0">
				{totalSlices > 0 && (
					<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-semibold whitespace-nowrap shrink-0" data-testid="cbct-grid-active-indicator">
						{activeCrossSectionIdx + 1}/{totalSlices}{nearestToothFdi ? `·#${nearestToothFdi}` : ""}
					</span>
				)}
				{viewMode && onChangeViewMode && (
					<div className="hidden xl:flex shrink-0">
						<DenteSegmented<ImplantGridViewMode>
							size="sm"
							value={viewMode}
							onChange={onChangeViewMode}
							ariaLabel="Вид срезов"
							className="shrink-0 [&_button]:h-6 [&_button]:min-h-[24px] [&_button]:px-1.5 [&_button]:text-[10px]"
							options={[
								{ value: "pano_grid_mode", label: "Сетка" },
								{ value: "pano_cross_mode", label: "ОПТГ" },
								{ value: "mpr_mode", label: "MPR" },
							]}
						/>
					</div>
				)}
			</div>

			<div className="flex items-center gap-1 shrink-0">
				<div className="w-[82px] shrink-0">
					<DenteSelect
						ariaLabel="Шаг срезов"
						testId="cbct-grid-step-select"
						value={resolvedStep}
						onChange={(val) => {
							const parsed = Number.parseFloat(val);
							if (Number.isFinite(parsed)) onChangeCrossSectionStepMm?.(parsed);
						}}
						className="md:[&>button]:h-7 md:[&>button]:min-h-[28px] md:[&>button]:px-1.5 md:[&>button]:text-[11px]"
						options={STEP_OPTIONS.map((opt) => ({
							value: String(opt.step),
							label: opt.label,
						}))}
					/>
				</div>

				<div className="hidden sm:block w-[72px] shrink-0">
					<DenteSelect
						ariaLabel="Сетка срезов"
						testId="cbct-grid-count-select"
						value={String(gridCount)}
						onChange={(val) => {
							const parsed = Number.parseInt(val, 10);
							if (Number.isFinite(parsed)) onSetGridCount(parsed);
						}}
						className="md:[&>button]:h-7 md:[&>button]:min-h-[28px] md:[&>button]:px-1.5 md:[&>button]:text-[11px]"
						options={GRID_SIZE_OPTIONS.map((num) => ({
							value: String(num),
							label: `${num} ср.`,
						}))}
					/>
				</div>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggleMorphometry}
					style={{ paddingInline: 7 }}
					className={`h-7 min-h-0 rounded-lg text-[11px] font-medium border gap-1 ${
						showMorphometryLines ? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)]" : "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"
					}`}
					title={showMorphometryLines ? "Скрыть замеры гребня" : "Показать замеры ширины гребня"}
					data-testid="cbct-grid-toggle-calipers"
					leftIcon={<Ruler className="w-3.5 h-3.5 shrink-0" />}
				/>

				<div className="flex items-center gap-0.5">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onNavigate(-1)}
						disabled={activeCrossSectionIdx <= 0}
						style={{ paddingInline: 0 }}
						className="h-7 min-h-0 w-7 rounded-md shadow-none"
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
						className="h-7 min-h-0 w-7 rounded-md shadow-none"
						title="Следующий срез"
						aria-label="Следующий срез"
						data-testid="cbct-grid-nav-next"
						leftIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>

				{onToggleMaximize && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onToggleMaximize}
						style={{ paddingInline: 0 }}
						className="h-7 min-h-0 w-7 rounded-md shadow-none"
						data-testid="cbct-grid-maximize-btn"
						aria-label={isMaximized ? "Свернуть сетку" : "Развернуть сетку"}
						leftIcon={isMaximized ? <Minimize2 className="w-3.5 h-3.5 shrink-0" /> : <Maximize2 className="w-3.5 h-3.5 shrink-0" />}
					/>
				)}
			</div>
		</div>
	);
};
