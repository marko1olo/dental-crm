import React from "react";
import { Layers, X } from "lucide-react";
import type { SlabProjectionMode } from "./cbctMprMath";
import { DenteButton, DenteSlider } from "../ui";

export interface CbctSlabFlyoutProps {
	readonly normalizedSlabMode: SlabProjectionMode;
	readonly slabThicknessMm: number;
	readonly onSelectSlabMode: (mode: SlabProjectionMode) => void;
	readonly onChangeSlabThicknessMm?: ((thicknessMm: number) => void) | undefined;
	readonly onClose: () => void;
}

export const CbctSlabFlyout: React.FC<CbctSlabFlyoutProps> = ({
	normalizedSlabMode,
	slabThicknessMm,
	onSelectSlabMode,
	onChangeSlabThicknessMm,
	onClose,
}) => {
	return (
		<div
			role="dialog"
			aria-label="Настройки толщины среза и проекции"
			data-testid="cbct-slab-flyout"
			className="w-64 bg-[var(--paper-strong)] border border-[var(--line)] shadow-xl rounded-xl p-3 text-[var(--ink)] max-sm:max-h-[calc(100vh-120px)] max-sm:overflow-y-auto"
		>
			<div className="flex items-center justify-between pb-2 border-b border-[var(--line)] mb-2.5">
				<div className="flex items-center gap-1.5">
					<Layers className="w-4 h-4 text-[var(--palette-teal-300)]" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						Толщина среза и проекция
					</span>
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-7 h-7 min-w-[28px] min-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
					aria-label="Закрыть меню"
				>
					<X className="w-4 h-4" />
				</DenteButton>
			</div>

			{/* Projection Modes */}
			<div className="space-y-1.5 mb-3">
				<span className="text-[11px] text-[var(--ink-muted)] font-medium">
					Режим проекции
				</span>
				<div className="grid grid-cols-2 gap-1">
					{(
						[
							{ id: "single", label: "Срез 1 мм", testId: "cbct-slab-mode-single", span2: true },
							{ id: "mip", label: "Плотный MIP", testId: "cbct-slab-mode-mip", span2: false },
							{ id: "average", label: "Усреднённый", testId: "cbct-slab-mode-average", span2: false },
							{ id: "minip", label: "Воздушный", testId: "cbct-slab-mode-minip", span2: false },
							{ id: "sum", label: "Сумма", testId: "cbct-slab-mode-sum", span2: false },
						] as const
					).map((modeItem) => {
						const active = normalizedSlabMode === modeItem.id;
						return (
							<DenteButton
								key={modeItem.id}
								variant="ghost"
								size="sm"
								onClick={() => onSelectSlabMode(modeItem.id)}
								className={`h-auto px-2 py-1.5 max-md:py-2 rounded-lg text-xs font-medium border ${
									modeItem.span2 ? "col-span-2" : ""
								} ${
									active
										? "bg-[rgba(94,234,212,0.14)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)] font-semibold"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]"
								}`}
								data-testid={modeItem.testId}
							>
								{modeItem.label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Slab Thickness Presets & Continuous Range Slider */}
			<div className="space-y-2">
				<div className="flex items-center justify-between text-xs">
					<span className="text-[11px] text-[var(--ink-muted)] font-medium">
						Толщина слоя
					</span>
					<span className="font-mono text-[var(--palette-teal-200)] font-semibold text-xs bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
						{slabThicknessMm <= 0.25 ? "0.0 мм (1 воксель)" : `${slabThicknessMm.toFixed(1)} мм`}
					</span>
				</div>

				{/* Quick millimeter presets */}
				<div className="flex items-center gap-1 overflow-x-auto pb-1">
					{[0, 0.5, 1, 2, 3, 5, 10, 15, 30].map((t) => (
						<DenteButton
							key={t}
							variant="ghost"
							size="sm"
							onClick={() => onChangeSlabThicknessMm?.(t)}
							data-testid={t === 15 ? "cbct-tool-slab-15mm" : `cbct-slab-thickness-${t}`}
							className={`h-auto px-2 py-0.5 max-md:py-1 rounded text-[11px] font-mono shrink-0 border ${
								Math.abs(slabThicknessMm - t) < 0.2
									? "bg-[rgba(94,234,212,0.14)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)] font-semibold"
									: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]"
							}`}
						>
							<span data-testid={`cbct-slab-thickness-${t}`}>{t === 0 ? "0 мм" : `${t}мм`}</span>
						</DenteButton>
					))}
				</div>

				<DenteSlider
					ariaLabel="Толщина слоя (мм)"
					min={0.0}
					max={30.0}
					step={0.25}
					value={slabThicknessMm}
					showValueBadge={false}
					onChange={(val) => onChangeSlabThicknessMm?.(val)}
					testId="cbct-slab-thickness-slider"
				/>
			</div>
		</div>
	);
};
