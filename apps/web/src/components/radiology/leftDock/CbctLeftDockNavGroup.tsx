/**
 * CbctLeftDockNavGroup.tsx — Кнопки навигации, окна контраста (W/L) и масштаба левого дока.
 */

import React from "react";
import { Crosshair, Hand, Sliders, ZoomIn } from "lucide-react";
import { DockTooltip, getToolBtnClass, type CbctToolMode } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockNavGroupProps {
	readonly activeTool: CbctToolMode;
	readonly onSelectTool: (tool: CbctToolMode) => void;
	readonly isWlMenuOpen?: boolean | undefined;
	readonly onToggleWlMenu?: (() => void) | undefined;
}

export const CbctLeftDockNavGroup: React.FC<CbctLeftDockNavGroupProps> = ({
	activeTool,
	onSelectTool,
	isWlMenuOpen = false,
	onToggleWlMenu,
}) => {
	return (
		<div className="flex flex-col gap-0.5 items-center">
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
						<span className="text-[10.5px] leading-none font-medium">Срез</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Окно и контраст (С)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => {
						onSelectTool("window_level");
						onToggleWlMenu?.();
					}}
					className={`relative ${getToolBtnClass(activeTool === "window_level" || isWlMenuOpen)}`}
					title="Окно и контраст (клавиша С)"
					data-testid="cbct-tool-wl"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Sliders className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Яркость</span>
					</span>
					<kbd
						aria-hidden="true"
						className="absolute top-0.5 right-0.5 text-[9px] leading-none font-sans font-semibold px-1 py-0.5 rounded bg-[var(--paper-strong)]/90 border border-[var(--line)] text-[var(--ink-muted)]"
					>
						С
					</kbd>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Перемещение среза (П)">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => onSelectTool("pan")}
					className={`relative ${getToolBtnClass(activeTool === "pan")}`}
					title="Перемещение среза (клавиша П)"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Hand className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium">Рука</span>
					</span>
					<kbd
						aria-hidden="true"
						className="absolute top-0.5 right-0.5 text-[9px] leading-none font-sans font-semibold px-1 py-0.5 rounded bg-[var(--paper-strong)]/90 border border-[var(--line)] text-[var(--ink-muted)]"
					>
						П
					</kbd>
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
					title="Масштаб снимка"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<ZoomIn className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium">Лупа</span>
					</span>
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
