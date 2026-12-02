/**
 * CbctLeftDockNavGroup.tsx — Кнопки навигации и манипуляций левого дока (Мандат 8b).
 */

import React from "react";
import { Crosshair, Hand, Sliders, ZoomIn } from "lucide-react";
import { DockTooltip, getToolBtnClass, type CbctToolMode } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockNavGroupProps {
	readonly activeTool: CbctToolMode;
	readonly onSelectTool: (tool: CbctToolMode) => void;
}

export const CbctLeftDockNavGroup: React.FC<CbctLeftDockNavGroupProps> = ({
	activeTool,
	onSelectTool,
}) => {
	return (
		<div className="flex flex-col gap-1 items-center">
			<DockTooltip text="Перекрестие (C)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("crosshair")}
					className={`px-0 ${getToolBtnClass(activeTool === "crosshair")}`}
					title="Перекрестие срезов"
				>
					<Crosshair className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Яркость / Контраст (W)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("window_level")}
					className={`px-0 ${getToolBtnClass(activeTool === "window_level")}`}
					title="Окно контрастности HU"
				>
					<Sliders className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Панорамирование (H)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("pan")}
					className={`px-0 ${getToolBtnClass(activeTool === "pan")}`}
					title="Перемещение среза"
				>
					<Hand className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Масштабирование (Z)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("zoom")}
					className={`px-0 ${getToolBtnClass(activeTool === "zoom")}`}
					title="Увеличение"
				>
					<ZoomIn className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
