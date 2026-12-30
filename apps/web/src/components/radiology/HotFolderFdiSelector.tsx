import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ADULT_FDI_TEETH, FDI_TOOTH_NAMES } from "./radiologyMath";
import { DenteButton } from "../ui";

export interface HotFolderFdiSelectorProps {
	selectedTeeth: string[];
	onToggleTooth: (tooth: string) => void;
	onSelectAllTeeth: () => void;
	onSelectUpperArch: () => void;
	onSelectLowerArch: () => void;
	onSelectFrontal: () => void;
	onSelectRightMolar: () => void;
	onSelectLeftMolar: () => void;
	readonly defaultExpanded?: boolean | undefined;
}

export const HotFolderFdiSelector: React.FC<HotFolderFdiSelectorProps> = ({
	selectedTeeth,
	onToggleTooth,
	onSelectAllTeeth,
	onSelectUpperArch,
	onSelectLowerArch,
	onSelectFrontal,
	onSelectRightMolar,
	onSelectLeftMolar,
	defaultExpanded = false,
}) => {
	const [isChartOpen, setIsChartOpen] = useState(defaultExpanded);

	const renderToothBtn = (tooth: string) => {
		const isSelected = selectedTeeth.includes(tooth);
		return (
			<DenteButton
				key={tooth}
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => onToggleTooth(tooth)}
				className={`hfi-tooth-btn [&.dente-ui-btn]:px-0 [&.dente-ui-btn]:min-w-0 [&.dente-ui-btn]:w-full [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:text-[11px] font-mono tabular-nums ${isSelected ? "selected" : ""}`}
				data-testid={`hfi-tooth-btn-${tooth}`}
				title={`${tooth}: ${FDI_TOOTH_NAMES[tooth] ?? ""}`}
			>
				{tooth}
			</DenteButton>
		);
	};

	return (
		<div className="space-y-2 relative">
			<h3 className="hfi-section-title">
				<span>Зубная формула (11–48)</span>
			</h3>

			<div className="hfi-fdi-box">
				<div className="hfi-fdi-quick-presets">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectAllTeeth}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-all-btn"
					>
						Все (ОПТГ)
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectUpperArch}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-upper-btn"
					>
						Верхняя
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectLowerArch}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-lower-btn"
					>
						Нижняя
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectFrontal}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-frontal-btn"
					>
						Фронт
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectRightMolar}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-right-molar-btn"
					>
						Правые
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onSelectLeftMolar}
						className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
						data-testid="hfi-fdi-left-molar-btn"
					>
						Левые
					</DenteButton>
				</div>

				<div className="flex items-center justify-between gap-2 pt-1">
					<p className="hfi-selected-teeth-summary m-0">
						Выбрано: <strong className="text-[var(--palette-teal-200)] font-mono">{selectedTeeth.join(", ") || "—"}</strong>
						{selectedTeeth.length === 1 && selectedTeeth[0] && FDI_TOOTH_NAMES[selectedTeeth[0]] && (
							<span className="block text-[10px] text-gray-400 mt-0.5">
								{FDI_TOOTH_NAMES[selectedTeeth[0]]}
							</span>
						)}
					</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsChartOpen((v) => !v)}
						data-testid="hfi-fdi-toggle-chart-btn"
						aria-expanded={isChartOpen}
						className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px] shrink-0 gap-1"
					>
						<span>{isChartOpen ? "Скрыть" : "Выбрать"}</span>
						{isChartOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
					</DenteButton>
				</div>

				{/* Symmetric 2-Row Anatomical Jaw Popover (18..11 | 21..28 over 48..41 | 31..38) */}
				{isChartOpen && (
					<div
						className="lg:absolute lg:right-full lg:top-0 lg:mr-3 lg:w-[480px] z-40 rounded-xl bg-[var(--palette-graphite-900)] border border-[var(--line)] p-3 shadow-2xl space-y-2 overflow-x-auto"
						data-testid="hfi-fdi-grid"
					>
						<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] px-0.5">
							<span>Правая сторона</span>
							<span>Левая сторона</span>
						</div>
						<div className="grid grid-cols-[1fr_1px_1fr] gap-2 items-center min-w-[420px]">
							<div className="hfi-fdi-arch-row">{ADULT_FDI_TEETH.quadrant1.map(renderToothBtn)}</div>
							<div className="w-px h-7 bg-white/20" />
							<div className="hfi-fdi-arch-row">{ADULT_FDI_TEETH.quadrant2.map(renderToothBtn)}</div>
						</div>
						<div className="hfi-fdi-divider" />
						<div className="grid grid-cols-[1fr_1px_1fr] gap-2 items-center min-w-[420px]">
							<div className="hfi-fdi-arch-row">{ADULT_FDI_TEETH.quadrant4.map(renderToothBtn)}</div>
							<div className="w-px h-7 bg-white/20" />
							<div className="hfi-fdi-arch-row">{ADULT_FDI_TEETH.quadrant3.map(renderToothBtn)}</div>
						</div>
					</div>
				)}
			</div>
		</div>
	);
};
