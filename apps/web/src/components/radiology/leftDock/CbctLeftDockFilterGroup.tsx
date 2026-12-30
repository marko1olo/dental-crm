/**
 * CbctLeftDockFilterGroup.tsx — Фильтры, цветовые карты, проекции среза и инверсия.
 */

import React from "react";
import { Contrast, Layers, Palette, SunMoon } from "lucide-react";
import { CBCT_COLORMAP_PRESETS, DockTooltip, getToolBtnClass } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockFilterGroupProps {
	readonly onToggleColormapMenu: () => void;
	readonly isColormapOpen: boolean;
	readonly colorMap?: string | number | undefined;
	readonly onToggleSlabMenu: () => void;
	readonly isSlabOpen: boolean;
	readonly sharpenAmount?: number | undefined;
	readonly onCycleSharpen: () => void;
	readonly invertColors?: boolean | undefined;
	readonly onToggleInvertColors?: (() => void) | undefined;
}

export const CbctLeftDockFilterGroup: React.FC<CbctLeftDockFilterGroupProps> = ({
	onToggleColormapMenu,
	isColormapOpen,
	colorMap,
	onToggleSlabMenu,
	isSlabOpen,
	sharpenAmount = 0,
	onCycleSharpen,
	invertColors,
	onToggleInvertColors,
}) => {
	const activeColorMapMode =
		typeof colorMap === "number"
			? (CBCT_COLORMAP_PRESETS[colorMap]?.id ?? "grayscale")
			: (colorMap ?? "grayscale");
	const colormapBadge =
		activeColorMapMode === "bone_density"
			? "Миш"
			: activeColorMapMode === "endo"
				? "Эндо"
				: activeColorMapMode === "inverted"
					? "Инв."
					: "Цвет";
	const sharpenActive = sharpenAmount > 0.05;
	const sharpenLabel = sharpenAmount >= 0.75 ? "Контур 2" : sharpenActive ? "Контур+" : "Контур";
	const sharpenActiveCls = sharpenActive
		? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line-strong)]"
		: "";

	return (
		<div className="flex flex-col gap-0.5 items-center">
			<DockTooltip text="Цветовые карты снимка">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={onToggleColormapMenu}
					className={`relative ${getToolBtnClass(isColormapOpen || activeColorMapMode !== "grayscale")}`}
					title="Цветовая палитра"
					data-testid="cbct-tool-colormap"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Palette className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] font-medium leading-none">{colormapBadge}</span>
					</span>
				</DenteButton>
			</DockTooltip>

			<DockTooltip text="Толщина среза / MIP / MinIP">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={onToggleSlabMenu}
					className={getToolBtnClass(isSlabOpen)}
					title="Толстый срез"
					data-testid="cbct-tool-slab"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Layers className="w-3.5 h-3.5 shrink-0" />
						<span className="text-[10.5px] leading-none font-medium">Слой</span>
					</span>
				</DenteButton>
			</DockTooltip>

			{onToggleInvertColors && (
				<DockTooltip text="Инвертировать цвета">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onToggleInvertColors}
						className={getToolBtnClass(Boolean(invertColors))}
						title="Инверсия негатив/позитив"
						data-testid="cbct-tool-invert"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<SunMoon className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Негатив</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}

			<DockTooltip text="Чёткость костных контуров">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={onCycleSharpen}
					className={`relative ${getToolBtnClass(false)} ${sharpenActiveCls}`}
					title="Чёткость контуров"
					data-testid="cbct-tool-sharpen"
				>
					<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
						<Contrast className={`w-3.5 h-3.5 shrink-0 ${sharpenActive ? "text-[var(--palette-teal-300)]" : ""}`} />
						<span className="text-[10.5px] font-medium leading-none whitespace-nowrap">{sharpenLabel}</span>
					</span>
				</DenteButton>
			</DockTooltip>
		</div>
	);
};
