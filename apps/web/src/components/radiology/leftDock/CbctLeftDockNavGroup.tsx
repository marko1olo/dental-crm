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
			<DockTooltip text="Перекрестие срезов (C)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("crosshair")}
					className={getToolBtnClass(activeTool === "crosshair")}
					title="Перекрестие срезов"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Crosshair className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[9px] leading-none font-medium">Срез</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Яркость / Контраст (W)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("window_level")}
					className={getToolBtnClass(activeTool === "window_level")}
					title="Окно контрастности HU"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Sliders className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[9px] leading-none font-medium">W/L</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Перемещение среза (H)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("pan")}
					className={getToolBtnClass(activeTool === "pan")}
					title="Перемещение среза"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Hand className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[9px] leading-none font-medium">Рука</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Увеличение (Z)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("zoom")}
					className={getToolBtnClass(activeTool === "zoom")}
					title="Увеличение"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<ZoomIn className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[9px] leading-none font-medium">Лупа</span>
					</span>
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
