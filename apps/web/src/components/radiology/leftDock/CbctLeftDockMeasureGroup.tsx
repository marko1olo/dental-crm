/**
 * CbctLeftDockMeasureGroup.tsx — Кнопки измерений: линейка, угломер, нерв, зонд (Мандат 8b).
 */

import React from "react";
import { CircleDot, Compass, Ruler } from "lucide-react";
import { NerveCanal } from "../../icons/DentalIcons";
import { DockTooltip, getToolBtnClass, type CbctToolMode } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockMeasureGroupProps {
	readonly activeTool: CbctToolMode;
	readonly onSelectTool: (tool: CbctToolMode) => void;
}

export const CbctLeftDockMeasureGroup: React.FC<CbctLeftDockMeasureGroupProps> = ({
	activeTool,
	onSelectTool,
}) => {
	return (
		<div className="flex flex-col gap-1 items-center">
			<DockTooltip text="Линейка (M)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("ruler")}
					className={`px-0 ${getToolBtnClass(activeTool === "ruler")}`}
					title="Измерительная линейка"
				>
					<Ruler className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Угломер (A)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("angle")}
					className={`px-0 ${getToolBtnClass(activeTool === "angle")}`}
					title="Угломер"
				>
					<Compass className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Трассировка нерва (N)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("nerve")}
					className={`px-0 ${getToolBtnClass(activeTool === "nerve")}`}
					title="Нижнечелюстной канал"
				>
					<NerveCanal className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Денситометр HU (P)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTool("probe")}
					className={`px-0 ${getToolBtnClass(activeTool === "probe")}`}
					title="Замер плотности ткани HU"
				>
					<CircleDot className="w-4 h-4" />
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
