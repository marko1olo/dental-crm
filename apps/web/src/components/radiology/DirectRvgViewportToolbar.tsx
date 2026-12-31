import React from "react";
import { Eye, FlipHorizontal, FlipVertical, Maximize2, Minus, Plus, RotateCcw, RotateCw } from "lucide-react";
import { DenteButton } from "../ui";

export interface DirectRvgViewportToolbarProps {
	zoom: number;
	flipH: boolean;
	flipV?: boolean;
	isSplitCompare: boolean;
	onZoomIn: () => void;
	onZoomOut: () => void;
	onRotate: () => void;
	onRotateCcw?: () => void;
	onToggleFlipH: () => void;
	onToggleFlipV?: () => void;
	onResetTransform: () => void;
	extraSlot?: React.ReactNode;
}

export const DirectRvgViewportToolbar: React.FC<DirectRvgViewportToolbarProps> = ({
	zoom,
	flipH,
	flipV = false,
	isSplitCompare,
	onZoomIn,
	onZoomOut,
	onRotate,
	onRotateCcw,
	onToggleFlipH,
	onToggleFlipV,
	onResetTransform,
	extraSlot,
}) => {
	return (
		<div className="rvg-viewport-top-toolbar">
			<div className="rvg-toolbar-glass-cluster">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onZoomIn}
					className="rvg-tool-btn"
					title="Увеличить (+)"
					aria-label="Увеличить"
					data-testid="rvg-zoom-in-btn"
					leftIcon={<Plus className="w-4 h-4 shrink-0" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onZoomOut}
					className="rvg-tool-btn"
					title="Уменьшить (-)"
					aria-label="Уменьшить"
					data-testid="rvg-zoom-out-btn"
					leftIcon={<Minus className="w-4 h-4 shrink-0" />}
				/>
				<span className="text-[11px] font-mono font-bold text-[var(--palette-graphite-200)] px-1 min-w-[36px] text-center shrink-0">
					{Math.round(zoom * 100)}%
				</span>
				<div className="rvg-zoom-divider" aria-hidden="true" />
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onRotateCcw ?? onRotate}
					className="rvg-tool-btn rvg-tool-btn--mobile-optional"
					title="Повернуть на 90° против часовой"
					aria-label="Повернуть против часовой"
					data-testid="rvg-rotate-ccw-btn"
					leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onRotate}
					className="rvg-tool-btn"
					title="Повернуть на 90° по часовой (R)"
					aria-label="Повернуть по часовой"
					data-testid="rvg-rotate-btn"
					leftIcon={<RotateCw className="w-4 h-4 shrink-0" />}
				/>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleFlipH}
					className={`rvg-tool-btn ${flipH ? "active" : ""}`}
					title="Отразить по горизонтали"
					aria-label="Отразить по горизонтали"
					data-testid="rvg-flip-btn"
					leftIcon={<FlipHorizontal className="w-4 h-4 shrink-0" />}
				/>
				{onToggleFlipV && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onToggleFlipV}
						className={`rvg-tool-btn rvg-tool-btn--mobile-optional ${flipV ? "active" : ""}`}
						title="Отразить по вертикали"
						aria-label="Отразить по вертикали"
						data-testid="rvg-flip-v-btn"
						leftIcon={<FlipVertical className="w-4 h-4 shrink-0" />}
					/>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onResetTransform}
					className="rvg-tool-btn"
					title="Сбросить масштаб и положение (0)"
					aria-label="Сбросить масштаб"
					data-testid="rvg-reset-transform-btn"
					leftIcon={<Maximize2 className="w-4 h-4 shrink-0" />}
				/>
			</div>

			{/* Center / Right: 1-Row Filters Toolbar Slot */}
			{extraSlot && (
				<div className="rvg-viewport-filters-slot pointer-events-auto flex items-center flex-wrap min-w-0 max-w-full justify-end">
					{extraSlot}
				</div>
			)}

			{/* Split compare indicator */}
			{isSplitCompare && (
				<div className="rvg-toolbar-glass-cluster text-xs font-semibold text-[var(--palette-teal-200)]">
					<Eye className="w-3.5 h-3.5 text-current shrink-0" />
					<span>Режим сравнения (Оригинал / Фильтр)</span>
				</div>
			)}
		</div>
	);
};

