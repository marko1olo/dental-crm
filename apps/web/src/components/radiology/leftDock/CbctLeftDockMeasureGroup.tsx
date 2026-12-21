/**
 * CbctLeftDockMeasureGroup.tsx — Кнопки измерений: линейка, угол, нерв, плотность HU.
 */

import React from "react";
import { Crosshair, Ruler, TriangleRight } from "lucide-react";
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
		<div className="flex flex-col gap-0.5 items-center">
			<DockTooltip text="Линейка (M)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("ruler")}
					className={getToolBtnClass(activeTool === "ruler")}
					title="Измерительная линейка"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Ruler className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Линейка</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Угломер (A)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("angle")}
					className={getToolBtnClass(activeTool === "angle")}
					title="Измерение углов"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<TriangleRight className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium">Угол</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Трассировка нерва (N)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("nerve")}
					className={getToolBtnClass(activeTool === "nerve")}
					title="Нижнечелюстной канал"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<NerveCanal className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium">Нерв</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Плотность кости HU (P)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("probe")}
					className={getToolBtnClass(activeTool === "probe")}
					title="Измерение плотности кости HU"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Crosshair className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Кость</span>
					</span>
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
